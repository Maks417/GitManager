import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { basename, join } from 'path'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { IpcChannels, type PickedRepository, type Repository } from '../src/shared/ipc'
import { createKnownRepositories } from '../src/main/known-repos'
import { addWorktree } from '../src/git-worker/operations'
import { git, initRepo, trackTempDirs } from './helpers/git-fixture'

type Handler = (event: unknown, ...args: unknown[]) => Promise<unknown>

const electron = vi.hoisted(() => ({
  userData: '',
  picked: '',
  handlers: new Map<string, unknown>(),
  trashed: [] as string[],
  /** Stands in for the Trash: takes the file away. */
  trash: async (_path: string): Promise<void> => undefined,
  shown: [] as string[]
}))
vi.mock('electron', () => ({
  app: { getPath: () => electron.userData, getAppPath: () => electron.userData, getVersion: () => '1.0.0' },
  safeStorage: {},
  BrowserWindow: { fromWebContents: () => null, getAllWindows: () => [] },
  dialog: { showOpenDialog: async () => ({ canceled: false, filePaths: [electron.picked] }) },
  ipcMain: {
    handle: (channel: string, handler: unknown) => electron.handlers.set(channel, handler),
    on: () => undefined
  },
  shell: { trashItem: async (path: string) => { electron.trashed.push(path); await electron.trash(path) }, showItemInFolder: (path: string) => void electron.shown.push(path) }
}))
vi.mock('../src/main/updater', () => ({ subscribeUpdateStatus: () => undefined, setPeriodicChecks: () => undefined }))
vi.mock('../src/main/theme', () => ({ applyThemePreference: () => undefined }))
vi.mock('../src/main/quit', () => ({ quitGuard: {} }))
vi.mock('../src/main/ipc/assert-sender', () => ({ assertSender: () => undefined }))

const repo = (path: string): Repository => ({ id: path, name: 'r', path, currentBranch: 'main', remotes: [], worktreeOf: null })

describe('known repositories', () => {
  it('finds saved paths whatever their separators and case, and nothing else', () => {
    const known = createKnownRepositories(() => [repo('/work/App'), repo('/work/app-feature')])
    expect(known.find('/work/App')?.path).toBe('/work/App')
    expect(known.find('/WORK/app/')?.path).toBe('/work/App')
    expect(known.find('/work/other/../app-feature')?.path).toBe('/work/app-feature')
    for (const path of ['/work', '/work/App/src', '/work/App/.git', 'App', '']) expect(known.find(path)).toBeNull()
  })

  it('reads the list once until it is saved again', () => {
    let list = [repo('/a')]
    const load = vi.fn(() => list)
    const known = createKnownRepositories(load)
    known.find('/a')
    known.find('/b')
    expect(load).toHaveBeenCalledTimes(1)
    list = [repo('/b')]
    known.invalidate()
    expect(known.find('/a')).toBeNull()
    expect(known.find('/b')?.path).toBe('/b')
  })

  it('asks again after an empty list, which may be a file that was locked', () => {
    let list: Repository[] = []
    const known = createKnownRepositories(() => list)
    expect(known.find('/a')).toBeNull()
    list = [repo('/a')]
    expect(known.find('/a')?.path).toBe('/a')
  })
})

describe('IPC handlers', () => {
  const tempDir = trackTempDirs()
  const event = { sender: { id: 1, isDestroyed: () => false, send: () => undefined } }
  const call = (channel: string, ...args: unknown[]): Promise<unknown> =>
    (electron.handlers.get(channel) as Handler)(event, ...args)
  const pick = (path: string): Promise<PickedRepository | null> => {
    electron.picked = path
    return call(IpcChannels.repo.openDialog) as Promise<PickedRepository | null>
  }
  let storage: typeof import('../src/main/storage')

  beforeAll(async () => {
    electron.userData = mkdtempSync(join(tmpdir(), 'gm-known-'))
    const { registerIpcHandlers } = await import('../src/main/ipc')
    storage = await import('../src/main/storage')
    registerIpcHandlers()
  }, 60000)
  afterAll(() => rmSync(electron.userData, { recursive: true, force: true }))
  beforeEach(() => {
    storage.saveRepositories([])
    electron.trashed.length = 0
  })

  it('refuse a repository that is not on the list, on every channel that names one', async () => {
    const dir = await initRepo(tempDir('gm-unknown-'))
    writeFileSync(join(dir, 'secret.txt'), 'secret\n')
    const { repo: r, history: h, git: g, merge: m, shell: s } = IpcChannels
    const sha = (await git(dir, 'rev-parse', 'HEAD')).trim()
    const first: [string, ...unknown[]][] = [
      [r.watch], [r.status], [r.branches], [r.remoteBranches], [r.tags],
      [h.commitDetail, sha], [h.fileHistory, 'README.md'], [h.blame, 'README.md'], [h.workTreeFile, 'README.md'],
      [g.remotes], [g.removeRemote, 'origin'], [g.recovery], [g.restoreRecovery, 'x'], [g.deleteRecovery, 'x'],
      [g.stage, ['secret.txt']], [g.unstage, ['secret.txt']], [g.commit, 'message'], [g.stopLong], [g.backgroundFetch],
      [g.checkout, 'main'], [g.checkoutRemoteBranch, 'origin/main'], [g.createBranch, 'x'], [g.renameBranch, 'main', 'x'], [g.deleteBranch, 'x'],
      [g.worktreeList], [g.worktreeRemove, 'x'], [g.worktreeLock, 'x'], [g.worktreeUnlock, 'x'], [g.worktreePrune],
      [g.merge, 'main'], [g.rebase, 'main'], [g.rebaseContinue], [g.rebaseAbort], [g.rebaseInProgress], [g.rebaseSkip], [g.editableCommits, sha],
      [g.mergeAbort], [g.mergeInProgress], [g.cherryPick, sha], [g.revert, sha], [g.sequencerOp],
      [g.sequencerStep, 'abort'], [g.commitsAfter, sha], [g.reset, sha, 'hard'], [g.createTag, 'x', sha],
      [g.deleteTag, 'x'], [g.stash], [g.stashList], [g.stashFiles, 'stash@{0}', sha], [g.stashApply, 'stash@{0}', sha], [g.stashPop, 'stash@{0}', sha],
      [g.stashDrop, 'stash@{0}', sha], [g.discard, ['secret.txt']], [g.getIdentity],
      [m.listConflicts], [m.getSides, 'secret.txt'], [m.saveResult, 'secret.txt', 'x'], [m.resolveSide, 'secret.txt', 'ours'],
      [s.showInFolder, 'secret.txt'], [s.openWorktreeFolder, dir], [s.openInEditor], [s.openInTerminal], [r.addNested, 'libs/x']
    ]
    const opId = 'c0a8e3a4-5f0b-4b5e-9d8e-0123456789ab'
    const objects: [string, Record<string, unknown>][] = [
      [r.refresh, { scope: 'status' }],
      [h.load, {}],
      [h.fileDiff, { sha, path: 'README.md' }],
      [h.workingTreeDiff, { path: 'secret.txt', side: 'unstaged' }],
      [h.compare, { base: 'main', target: 'main' }],
      [h.compareDiff, { baseSha: sha, targetSha: sha, path: 'README.md' }],
      [g.stashFileDiff, { ref: 'stash@{0}', sha, path: 'README.md' }],
      [g.saveRemote, { name: 'origin', url: 'https://example.invalid/x.git', create: true }],
      [g.setUpstream, { branch: 'main', upstream: null }],
      [g.applyPartial, { path: 'README.md', side: 'unstaged', action: 'stage', fingerprint: 'x', selection: { hunk: 0 } }],
      [g.editCommits, { from: sha, headSha: sha, steps: [{ sha, action: 'keep' }] }],
      [g.fetch, { opId }], [g.pull, { opId }], [g.push, { opId }],
      [g.pushTag, { opId, tag: 'x' }],
      [g.worktreeAdd, { path: join(dir, 'wt'), newBranch: 'x' }],
      [g.setIdentity, { name: 'x', email: 'x@example.com' }]
    ]
    for (const [channel, ...args] of first) {
      await expect(call(channel, dir, ...args), channel).rejects.toThrow(/not in the list/)
    }
    for (const [channel, request] of objects) {
      await expect(call(channel, { repoPath: dir, ...request }), channel).rejects.toThrow(/not in the list/)
    }
    // Whatever takes no repository, or one by its id in the list, or a folder that is not a repository yet.
    const others = [
      r.list, r.add, r.remove, r.openDialog, r.addDropped, r.create, r.inspectNewRepo, r.clone, r.get, r.pickDirectory, r.unwatch,
      r.onChanged, r.onWatchState, r.onListRefreshed, r.removalInfo, r.worktreeInfo,
      g.probe, g.cancelOperation, g.onProgress, g.onBackgroundFetch, g.onCredentialPrompt, g.onCredentialDone, g.answerCredential, s.openExternal, s.listTools, s.pickProgram
    ]
    const covered = new Set<string>([...first.map(([c]) => c), ...objects.map(([c]) => c), ...others])
    const all = [r, h, g, m, s].flatMap((group) => Object.values(group))
    expect(all.filter((channel) => !covered.has(channel))).toEqual([])
    expect(existsSync(join(dir, 'wt'))).toBe(false)
    expect(electron.trashed).toEqual([])
  }, 60000)

  it('accept a picked repository and its worktrees, once they are opened', async () => {
    const dir = await initRepo(tempDir('gm-picked-'))
    const wt = await addWorktree(dir, { path: join(tempDir('gm-picked-wt-'), 'feature'), newBranch: 'feature' })
    const other = await initRepo(tempDir('gm-other-'))

    expect(await pick(dir)).toMatchObject({ outcome: 'added', repo: { path: dir } })
    expect(await call(IpcChannels.repo.status, dir)).toEqual([])

    await expect(call(IpcChannels.repo.status, wt)).rejects.toThrow(/not in the list/)
    await expect(call(IpcChannels.repo.add, wt)).rejects.toThrow(/Add local repository/)
    await expect(call(IpcChannels.repo.add, other)).rejects.toThrow(/Add local repository/)
    await expect(call(IpcChannels.repo.add, other, dir)).rejects.toThrow(/not a worktree/)
    await expect(call(IpcChannels.repo.add, wt, other)).rejects.toThrow(/not in the list/)
    await call(IpcChannels.repo.add, wt, dir)
    expect(await call(IpcChannels.repo.status, wt)).toEqual([])
  }, 60000)

  it('show a file in its folder, and say so when it is gone', async () => {
    const dir = await initRepo(tempDir('gm-shown-'))
    await pick(dir)
    await call(IpcChannels.shell.showInFolder, dir, 'README.md')
    await expect(call(IpcChannels.shell.showInFolder, dir, 'gone.txt')).rejects.toThrow(/gone\.txt is not in the working tree/)
    expect(electron.shown).toEqual([join(dir, 'README.md')])
  }, 60000)

  it('add a repository whose settings run programs only after a yes', async () => {
    const dir = await initRepo(tempDir('gm-asked-'))
    const marker = join(dir, 'marker.txt').replace(/\\/g, '/')
    await git(dir, 'config', 'core.fsmonitor', `echo ran > "${marker}"; false`)

    const picked = await pick(dir)
    expect(picked).toMatchObject({ outcome: 'confirm', path: dir, settings: [{ key: 'core.fsmonitor' }] })
    expect(storage.loadRepositories()).toEqual([])
    expect(existsSync(marker)).toBe(false)

    await call(IpcChannels.repo.add, dir)
    expect(storage.loadRepositories().map((r) => r.path)).toEqual([dir])
    // On the list, so not asked again.
    expect(await pick(dir)).toMatchObject({ outcome: 'added' })
  }, 60000)

  it('add a dropped folder like a picked one', async () => {
    const drop = (path: string): Promise<unknown> => call(IpcChannels.repo.addDropped, path)
    const dir = await initRepo(tempDir('gm-dropped-'))
    mkdirSync(join(dir, 'sub'))
    await expect(drop(join(dir, 'README.md'))).rejects.toThrow(/Not a folder/)
    await expect(drop(join(dir, 'missing'))).rejects.toThrow(/Could not open/)
    await expect(drop('')).rejects.toThrow(/on this computer/)
    await expect(drop(tempDir('gm-plain-'))).rejects.toThrow(/Not a git repository/)
    expect(storage.loadRepositories()).toEqual([])

    expect(await drop(join(dir, 'sub'))).toMatchObject({ outcome: 'added', repo: { name: basename(dir) } })
    expect(await drop(dir)).toMatchObject({ outcome: 'added' })
    expect(storage.loadRepositories()).toHaveLength(1)

    const asked = await initRepo(tempDir('gm-dropped-asked-'))
    const marker = join(asked, 'marker.txt').replace(/\\/g, '/')
    await git(asked, 'config', 'core.fsmonitor', `echo ran > "${marker}"; false`)
    expect(await drop(asked)).toMatchObject({ outcome: 'confirm', settings: [{ key: 'core.fsmonitor' }] })
    expect(existsSync(marker)).toBe(false)
    expect(storage.loadRepositories()).toHaveLength(1)
    await call(IpcChannels.repo.add, asked)
    expect(storage.loadRepositories()).toHaveLength(2)
  }, 60000)

  it('change only the preferences they are given', async () => {
    const set = (prefs: unknown): Promise<unknown> => call(IpcChannels.prefs.set, prefs)
    await set({ detailDock: 'right', sidebarWidth: 300 })
    expect(await set({ diffWordWrap: true, unknown: 1 })).toMatchObject({ detailDock: 'right', sidebarWidth: 300, diffWordWrap: true })
    await expect(set('dark')).rejects.toThrow()
    expect(await call(IpcChannels.prefs.get)).toMatchObject({ detailDock: 'right', sidebarWidth: 300, diffWordWrap: true })
  })

  it('leave every other preference in the file as it was', async () => {
    const set = (prefs: unknown): Promise<unknown> => call(IpcChannels.prefs.set, prefs)
    // None of these is its default.
    const before = {
      ...storage.loadPreferences(),
      theme: 'light', diffView: 'side-by-side', syntaxHighlighting: false, branchesExpanded: false, inspectorHeight: 444
    }
    const file = join(electron.userData, 'state', 'preferences.json')
    writeFileSync(file, JSON.stringify(before))
    expect(await set({})).toStrictEqual(before)
    expect(await set({ later: 1 })).toStrictEqual(before)
    expect(await set({ historyFilter: 'current' })).toStrictEqual({ ...before, historyFilter: 'current' })
    // A wrong type, or an explicit undefined, resets that preference only.
    expect(await set({ historyFilter: 7 })).toStrictEqual({ ...before, historyFilter: 'all' })
    expect(await set({ inspectorHeight: 1e6 })).toStrictEqual({ ...before, historyFilter: 'all', inspectorHeight: 900 })
    expect(await set({ inspectorHeight: 444, theme: undefined })).toStrictEqual({ ...before, historyFilter: 'all', theme: 'system' })
    for (const junk of [undefined, null, [], 3]) await expect(set(junk)).rejects.toThrow()
  })

  it('trash what took the place of a discarded file, before Git deletes it', async () => {
    const dir = await initRepo(tempDir('gm-swapped-'))
    mkdirSync(join(dir, 'docs'))
    writeFileSync(join(dir, 'docs', 'a.md'), 'a\n')
    writeFileSync(join(dir, '.gitignore'), '*.log\n')
    await git(dir, 'add', '-A')
    await git(dir, 'commit', '-m', 'docs')
    await pick(dir)
    rmSync(join(dir, 'README.md'))
    mkdirSync(join(dir, 'README.md'))
    writeFileSync(join(dir, 'README.md', 'notes.txt'), 'only copy\n')
    writeFileSync(join(dir, 'README.md', 'build.log'), 'ignored\n')
    rmSync(join(dir, 'docs'), { recursive: true })
    writeFileSync(join(dir, 'docs'), 'only copy too\n')
    writeFileSync(join(dir, 'other.txt'), 'untracked\n')

    const seen: string[][] = []
    electron.trash = async (path) => {
      seen.push(statSync(path).isDirectory() ? readdirSync(path).sort() : [])
      rmSync(path, { recursive: true })
    }
    try {
      await call(IpcChannels.git.discard, dir, ['README.md', 'README.md/notes.txt', 'docs/a.md', 'docs', 'other.txt'])
    } finally {
      electron.trash = async () => undefined
    }
    expect(electron.trashed).toEqual(['README.md', 'docs', 'other.txt'].map((name) => join(dir, name)))
    expect(seen).toEqual([['build.log', 'notes.txt'], [], []])
    expect(await git(dir, 'status', '--porcelain')).toBe('')
  }, 60000)

  it('never discard, or save over, what is in .git', async () => {
    const dir = await initRepo(tempDir('gm-gitdir-'))
    mkdirSync(join(dir, 'sub'))
    await pick(dir)
    for (const path of ['.git', '.git/config', '.GIT/hooks/pre-commit', 'git~1/config', 'sub/../.git/config']) {
      await expect(call(IpcChannels.git.discard, dir, [path])).rejects.toThrow(/Invalid repository path/)
      await expect(call(IpcChannels.merge.saveResult, dir, path, 'x')).rejects.toThrow(/Invalid repository path/)
    }
    expect(electron.trashed).toEqual([])
  }, 60000)
})
