import { existsSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppPreferences, BackgroundFetchState, RemoteOpResult, Repository } from '../src/shared/ipc'
import { findHttpBackend, gitHttpServer } from './helpers/git-http-server'
import { gatedRemote, type GatedRemote } from './helpers/gated-remote'
import { git, initRepo, trackTempDirs } from './helpers/git-fixture'
import { bypassProxyForLocalhost } from './helpers/stalling-server'

// The app's own scheduler, remote operations and Git client, which runs Git in this process as there is no worker.
const electron = vi.hoisted(() => ({ userData: '' }))
vi.mock('electron', () => ({
  app: { getPath: () => electron.userData, getAppPath: () => electron.userData, isPackaged: false },
  safeStorage: { isEncryptionAvailable: () => false },
  utilityProcess: {},
  net: { isOnline: () => true },
  powerMonitor: { getSystemIdleTime: () => 0 },
  BrowserWindow: { fromWebContents: () => ({ isVisible: () => true, isMinimized: () => false }) }
}))

const REACHED = { timeout: 20_000, interval: 20 }
const tempDir = trackTempDirs()
const on = { backgroundFetch: true, backgroundFetchMinutes: 15 } as AppPreferences
const off = { ...on, backgroundFetch: false }
const sha = async (dir: string, rev: string): Promise<string> => (await git(dir, 'rev-parse', rev)).trim()

describe('background fetch with Git', () => {
  bypassProxyForLocalhost({ beforeAll, afterAll })

  let client: typeof import('../src/git-worker/client')
  let remoteOps: typeof import('../src/main/remote-ops')
  let service: (typeof import('../src/main/background-fetch'))['backgroundFetch']
  let storage: typeof import('../src/main/storage')
  let states: (BackgroundFetchState | null)[] = []
  const sender = {
    id: 1,
    isDestroyed: () => false,
    once: () => undefined,
    removeListener: () => undefined,
    send: (channel: string, state: BackgroundFetchState | null) => {
      if (channel === 'git:on-background-fetch') states.push(state)
    }
  } as unknown as Electron.WebContents
  const last = (): BackgroundFetchState | null | undefined => states.at(-1)

  beforeAll(async () => {
    electron.userData = realpathSync.native(mkdtempSync(join(tmpdir(), 'gm-background-')))
    // Soon enough for a test, and a second one well after everything a test does with the first.
    process.env.GIT_MANAGER_TEST_BACKGROUND_FETCH_MS = '300'
    client = await import('../src/git-worker/client')
    remoteOps = await import('../src/main/remote-ops')
    service = (await import('../src/main/background-fetch')).backgroundFetch
    storage = await import('../src/main/storage')
    client.setGitAskpassFolder(join(electron.userData, 'askpass'))
  }, 60_000)
  afterAll(() => {
    delete process.env.GIT_MANAGER_TEST_BACKGROUND_FETCH_MS
    rmSync(electron.userData, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  })
  beforeEach(() => {
    states = []
  })
  afterEach(async () => {
    service.setPreferences(off)
    service.setRepository(sender, null)
    client.reopenGit()
    await vi.waitFor(() => expect(remoteOps.isRemoteOperationRunning()).toBe(false), REACHED)
  })

  const open = (dir: string): void => {
    const repo: Repository = { id: dir, name: 'r', path: dir, currentBranch: 'main', remotes: [], worktreeOf: null }
    storage.saveRepositories([repo])
    service.setRepository(sender, dir)
    service.setPreferences(on)
  }
  /** A repository whose background fetch has started and waits at the remote. */
  async function duringFetch(): Promise<{ dir: string; remote: GatedRemote }> {
    const dir = await initRepo(tempDir('gm-bg-'))
    await git(dir, 'config', 'core.autocrlf', 'false')
    await git(dir, 'branch', 'side')
    const remote = await gatedRemote(dir, tempDir)
    open(dir)
    await vi.waitFor(() => expect(remote.waiting()).toBe(true), REACHED)
    expect(last()?.running).toBe(true)
    return { dir, remote }
  }
  const user = (kind: 'fetch' | 'pull' | 'push', dir: string): Promise<RemoteOpResult> =>
    remoteOps.runRemoteOperation(sender, kind, { repoPath: dir, opId: `user-${kind}-1` })

  it.each(['pull', 'fetch'] as const)('gives way to a %s of the user', async (kind) => {
    const { dir, remote } = await duringFetch()
    const mine = user(kind, dir)
    // Only the background fetch waits at the closed gate; it ends though nobody opens it.
    await vi.waitFor(() => expect(last()?.running).toBe(false), REACHED)
    expect(last()?.problem).toBeNull()
    remote.open()
    expect(await mine).toEqual({ outcome: 'done' })
    expect(await sha(dir, kind === 'pull' ? 'HEAD' : 'origin/main')).toBe(remote.newSha)
    expect(last()?.lastFetchedAt).not.toBeNull()
  }, 60_000)

  it('gives way to a push and to a checkout, which need no open gate', async () => {
    const { dir } = await duringFetch()
    await git(dir, 'checkout', '-q', '-b', 'mine')
    await git(dir, 'config', 'push.default', 'current')
    await remoteOps.runRemoteOperation(sender, 'push', { repoPath: dir, opId: 'user-push-1', remote: 'origin', targetBranch: 'mine', setUpstream: true })
    expect(await sha(dir, 'origin/mine')).toBe(await sha(dir, 'HEAD'))
    expect(last()?.running).toBe(false)
    expect(last()?.problem).toBeNull()

    const other = await duringFetch()
    await client.checkoutRef(other.dir, 'side')
    expect((await git(other.dir, 'branch', '--show-current')).trim()).toBe('side')
    await vi.waitFor(() => expect(last()?.running).toBe(false), REACHED)
    expect(last()?.problem).toBeNull()
  }, 90_000)

  it('stays beside staging, a commit and Stop, and then brings the new commit', async () => {
    const { dir, remote } = await duringFetch()
    writeFileSync(join(dir, 'new.txt'), 'new\n')
    await client.stagePaths(dir, ['new.txt'])
    const mine = await client.commit(dir, 'Mine')
    // Old enough for Stop.
    const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 60_000)
    expect(await client.stopLongGit(dir)).toEqual({ stopped: false, removedLock: false })
    clock.mockRestore()
    expect(last()?.running).toBe(true)
    remote.open()
    await vi.waitFor(() => expect(last()).toMatchObject({ running: false, problem: null, updates: 1 }), REACHED)
    expect(await sha(dir, 'origin/main')).toBe(remote.newSha)
    expect(await sha(dir, 'HEAD')).toBe(mine)
  }, 60_000)

  it('ends when it is turned off, and when the app quits, which does not wait for it', async () => {
    const { dir } = await duringFetch()
    const before = await sha(dir, 'origin/main')
    service.setPreferences(off)
    await vi.waitFor(() => expect(remoteOps.isRemoteOperationRunning()).toBe(false), REACHED)
    expect(last()).toBeNull()
    expect(await sha(dir, 'origin/main')).toBe(before)

    await duringFetch()
    expect(client.mayBeWriting()).toBe(false)
    expect(await client.closeGitForQuit()).toEqual([])
    await vi.waitFor(() => expect(remoteOps.isRemoteOperationRunning()).toBe(false), REACHED)
    const count = states.length
    // Well past the interval: nothing starts any more.
    await new Promise((resolve) => setTimeout(resolve, 1000))
    expect(states.slice(count).some((state) => state?.running)).toBe(false)
  }, 90_000)

  it('does not start during a merge that is not finished', async () => {
    const dir = await initRepo(tempDir('gm-bg-merge-'))
    const remote = await gatedRemote(dir, tempDir)
    writeFileSync(join(dir, '.git', 'MERGE_HEAD'), `${await sha(dir, 'HEAD')}\n`)
    open(dir)
    await new Promise((resolve) => setTimeout(resolve, 1500))
    expect(remote.waiting()).toBe(false)
    expect(states.some((state) => state?.running)).toBe(false)
  }, 60_000)

  it.skipIf(findHttpBackend() === null)('gives up when a sign-in is needed, until a fetch of the user works', async () => {
    const root = tempDir('gm-bg-served-')
    const dir = await initRepo(tempDir('gm-bg-http-'))
    await git(dir, 'clone', '-q', '--bare', '.', join(root, 'team.git'))
    const server = await gitHttpServer({ root, accept: ['octo:right'] })
    try {
      await git(dir, 'remote', 'add', 'origin', `${server.origin}/team.git`)
      open(dir)
      await vi.waitFor(() => expect(last()?.problem?.kind).toBe('sign-in'), REACHED)
      const count = states.length
      await new Promise((resolve) => setTimeout(resolve, 1500))
      expect(states).toHaveLength(count)
      expect(server.received).toEqual([])

      // The user stored the sign-in with Git meanwhile.
      const helper = join(tempDir('gm-bg-helper-'), 'helper.sh').replace(/\\/g, '/')
      writeFileSync(helper, '#!/bin/sh\necho username=octo\necho password=right\n', { mode: 0o755 })
      await git(dir, 'config', 'credential.helper', `!sh "${helper}"`)
      expect((await user('fetch', dir)).outcome).toBe('done')
      expect(last()?.problem).toBeNull()
      await vi.waitFor(() => expect(states.slice(count).some((state) => state?.running)).toBe(true), REACHED)
      expect(existsSync(join(dir, '.git', 'FETCH_HEAD'))).toBe(true)
    } finally {
      await server.close()
    }
  }, 60_000)
})
