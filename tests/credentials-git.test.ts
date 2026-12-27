import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { SIGN_IN_CANCELLED, SIGN_IN_NEEDED, type CredentialQuestion, type CredentialReply } from '../src/shared/credentials'
import type { ProviderAccount } from '../src/shared/ipc'
import { setLogSink, type LogEntry } from '../src/shared/log'
import { redactValue } from '../src/shared/log-redaction'
import { setAskpassFolder, type OperationCredentials } from '../src/git-worker/credentials/sign-in'
import { cloneRepository, fetchRemote, pushRemote } from '../src/git-worker/operations'
import { closeGitForQuit } from '../src/git-worker/quit-control'
import { reopenWrites } from '../src/git-worker/write-tracker'
import { accountFor } from '../src/main/git-sign-in'
import { findHttpBackend, gitHttpServer, type GitHttpServer, type GitHttpServerOptions } from './helpers/git-http-server'
import { git, initRepo, trackTempDirs } from './helpers/git-fixture'
import { selfSignedCert } from './helpers/self-signed-cert'
import { bypassProxyForLocalhost } from './helpers/stalling-server'

const hasBackend = findHttpBackend() !== null
if (!hasBackend) console.warn('Skipped: this Git comes without http-backend, so there is no server to sign in to.')

const TOKEN = 'stored-token-123'
const tls = selfSignedCert()
const tempDir = trackTempDirs()

/** Stands in for main and its window: connected accounts first, then the queued answers of the user. */
class FakeUser implements OperationCredentials {
  interactive = true
  accounts: ProviderAccount[] = []
  answers: (string | null)[] = []
  questions: CredentialQuestion[] = []
  signals: AbortSignal[] = []
  /** Leaves the questions open instead. */
  silent = false

  ask = async (question: CredentialQuestion, signal: AbortSignal): Promise<CredentialReply> => {
    const match = accountFor(this.accounts, question)
    if (match) return { from: 'account', value: match.answer === 'token' ? TOKEN : match.answer.username }
    if (!question.interactive) return { from: 'nobody' }
    this.questions.push(question)
    this.signals.push(signal)
    if (this.silent) return new Promise((resolve) => signal.addEventListener('abort', () => resolve({ from: 'nobody' })))
    const answer = this.answers.shift()
    if (answer === undefined) throw new Error(`Unexpected question: ${question.text}`)
    return answer === null ? { from: 'cancelled' } : { from: 'user', value: answer }
  }
}

const account = (host: string, username = 'octo'): ProviderAccount => ({
  id: `gitlab:${host}:${username}`,
  provider: 'gitlab',
  username,
  displayName: username,
  host,
  baseUrl: `https://${host}`
})

describe.skipIf(!hasBackend)('signing in to a Git server', () => {
  const servers: GitHttpServer[] = []
  const log: LogEntry[] = []
  let user: FakeUser
  let root: string

  bypassProxyForLocalhost({ beforeAll, afterAll })

  beforeAll(async () => {
    root = mkdtempSync(join(tmpdir(), 'gm-served-'))
    await initRepo(root)
    await git(root, 'clone', '-q', '--bare', '.', 'team.git')
    await git(join(root, 'team.git'), 'config', 'http.receivepack', 'true')
  })
  afterAll(() => rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }))

  beforeEach(async () => {
    log.length = 0
    setLogSink('worker', (entry) => log.push(entry), 'debug')
    const base = tempDir('gm sign-in ')
    // The folder's name has a space, like "Application Support".
    setAskpassFolder(join(base, 'ask pass'))
    // The user's own setting: whom to believe.
    writeFileSync(join(base, 'cert.pem'), tls.cert)
    await git(base, 'config', '--global', 'http.sslCAInfo', join(base, 'cert.pem').replace(/\\/g, '/'))
    user = new FakeUser()
  })

  afterEach(async () => {
    setLogSink('worker', null)
    await Promise.all(servers.splice(0).map((server) => server.close()))
  })

  const serve = async (options: Partial<GitHttpServerOptions> = {}): Promise<GitHttpServer> => {
    const server = await gitHttpServer({ root, tls, ...options })
    servers.push(server)
    return server
  }
  const clone = async (url: string): Promise<string> => {
    const target = join(tempDir('gm-clone-'), 'team')
    const result = await cloneRepository(url, target, { credentials: user })
    expect(result.outcome).toBe('done')
    return target
  }
  /** Everything logged, as it reaches the file. */
  const logged = (): string => JSON.stringify(redactValue(log))

  it('clones with the token of the account on that host, without asking', async () => {
    const server = await serve({ accept: [`octo:${TOKEN}`] })
    user.accounts = [account(server.host)]
    const repo = await clone(`${server.origin}/team.git`)
    expect(existsSync(join(repo, 'README.md'))).toBe(true)
    expect(user.questions).toEqual([])
    expect(server.received).toEqual([`octo:${TOKEN}`])
    expect(logged()).not.toContain(TOKEN)
  })

  it('fetches and pushes with it as well', async () => {
    const server = await serve({ accept: [`octo:${TOKEN}`] })
    user.accounts = [account(server.host)]
    const repo = tempDir('gm-work-')
    await git(repo, 'clone', '-q', join(root, 'team.git'), '.')
    await git(repo, 'remote', 'set-url', 'origin', `${server.origin}/team.git`)
    expect(await fetchRemote(repo, { credentials: user })).toMatchObject({ outcome: 'done' })
    await git(repo, 'config', 'user.name', 'T')
    await git(repo, 'config', 'user.email', 't@example.com')
    await git(repo, 'commit', '--allow-empty', '-m', 'More')
    expect(await pushRemote(repo, { credentials: user })).toMatchObject({ outcome: 'done' })
    expect(await git(join(root, 'team.git'), 'log', '-1', '--format=%s', 'main')).toBe('More\n')
    expect(user.questions).toEqual([])
    expect(server.received).toEqual([`octo:${TOKEN}`])
    expect(logged()).not.toContain(TOKEN)
  })

  it('asks the user where no account is connected, and keeps question and answer out of the log', async () => {
    const server = await serve({ accept: ['älice:päss "wörd" %s \\n $HOME'] })
    user.answers = ['älice', 'päss "wörd" %s \\n $HOME']
    const repo = await clone(`${server.origin}/team.git`)
    expect(user.questions).toMatchObject([
      { kind: 'username', protocol: 'https', host: server.host, username: null, rejected: null },
      { kind: 'password', protocol: 'https', host: server.host, username: 'älice', rejected: null }
    ])
    // Nothing of this stays in the repository.
    expect(await git(repo, 'config', '--list', '--local')).not.toMatch(/lice|askpass/)
    expect(logged()).not.toMatch(/wörd|lice|Password for|Username for/)
  })

  it('gives the token to no other host: another port, another name, a redirect or a rewritten address', async () => {
    const other = await serve({ accept: [] })
    const mine = await serve({ redirectTo: other.origin, accept: [`octo:${TOKEN}`] })
    user.accounts = [account(mine.host)]
    const attempt = async (url: string): Promise<void> => {
      user.answers = [null]
      await expect(cloneRepository(url, join(tempDir('gm-clone-'), 'x'), { credentials: user })).rejects.toThrow(SIGN_IN_CANCELLED)
    }
    // Another port; the same machine by another name; sent on by the account's own host.
    await attempt(`${other.origin}/team.git`)
    await attempt(`https://localhost:${other.port}/team.git`)
    await attempt(`${mine.origin}/team.git`)
    expect(user.questions.map((question) => question.host)).toEqual([other.host, `localhost:${other.port}`, other.host])

    // The repository's settings turn the account's address into another one.
    const repo = await initRepo(tempDir('gm-repo-'))
    await git(repo, 'remote', 'add', 'origin', `${mine.origin}/team.git`)
    await git(repo, 'config', `url.${other.origin}/.insteadOf`, `${mine.origin}/`)
    user.answers = [null]
    await expect(fetchRemote(repo, { credentials: user })).rejects.toThrow(SIGN_IN_CANCELLED)
    expect(other.received).toEqual([])
    expect(mine.received).toEqual([])
  })

  it('does not give the token over plain HTTP, or where the repository changes whom to believe', async () => {
    const plain = await serve({ tls: undefined, accept: [] })
    const server = await serve({ accept: [`octo:${TOKEN}`] })
    user.accounts = [account(plain.host), account(server.host)]
    const repo = await initRepo(tempDir('gm-repo-'))
    await git(repo, 'remote', 'add', 'origin', `${plain.origin}/team.git`)
    user.answers = [null]
    await expect(fetchRemote(repo, { credentials: user })).rejects.toThrow(SIGN_IN_CANCELLED)

    await git(repo, 'remote', 'set-url', 'origin', `${server.origin}/team.git`)
    await git(repo, 'config', 'http.sslVerify', 'false')
    user.answers = [null]
    await expect(fetchRemote(repo, { credentials: user })).rejects.toThrow(SIGN_IN_CANCELLED)
    expect(user.questions.at(-1)).toMatchObject({ host: server.host, tokenAllowed: false })
    await git(repo, 'config', '--unset', 'http.sslVerify')
    expect(await fetchRemote(repo, { credentials: user })).toMatchObject({ outcome: 'done' })
    expect(plain.received).toEqual([])
  })

  it('stops at Cancel with a short message, and leaves no folder behind', async () => {
    const server = await serve()
    user.answers = ['alice', null]
    const target = join(tempDir('gm-clone-'), 'team')
    await expect(cloneRepository(`${server.origin}/team.git`, target, { credentials: user })).rejects.toThrow(
      new Error(SIGN_IN_CANCELLED)
    )
    expect(existsSync(target)).toBe(false)
    expect(server.received).toEqual([])
  })

  it('asks again after a wrong password, three times at most', async () => {
    const server = await serve({ accept: ['alice:right'] })
    user.answers = ['alice', 'wrong', 'alice', 'right']
    await clone(`${server.origin}/team.git`)
    expect(user.questions.map((question) => question.rejected)).toEqual([null, null, 'answer', 'answer'])

    user.answers = Array.from({ length: 6 }, () => 'nope')
    await expect(
      cloneRepository(`${server.origin}/team.git`, join(tempDir('gm-clone-'), 'x'), { credentials: user })
    ).rejects.toThrow('Authentication failed')
    expect(user.answers).toEqual([])
  })

  it.each(['401', '403'])('tries a stored token once: after %s the user is asked, and told why', async (status) => {
    const server = await serve({
      accept: ['alice:right', ...(status === '403' ? [`octo:${TOKEN}`] : [])],
      forbid: [`octo:${TOKEN}`]
    })
    user.accounts = [account(server.host)]
    user.answers = ['alice', 'right']
    await clone(`${server.origin}/team.git`)
    expect(user.questions.map((question) => question.rejected)).toEqual(['token', 'token'])
    expect(server.received).toEqual([`octo:${TOKEN}`, 'alice:right'])
  })

  it('never asks when not interactive, but still uses a stored token', async () => {
    const server = await serve({ accept: [`octo:${TOKEN}`] })
    const repo = await initRepo(tempDir('gm-repo-'))
    await git(repo, 'remote', 'add', 'origin', `${server.origin}/team.git`)
    user.interactive = false
    await expect(fetchRemote(repo, { credentials: user })).rejects.toThrow(SIGN_IN_NEEDED)
    user.accounts = [account(server.host)]
    expect(await fetchRemote(repo, { credentials: user })).toMatchObject({ outcome: 'done' })
    // A token that is refused is not tried again either.
    server.accept.clear()
    server.received.length = 0
    await expect(fetchRemote(repo, { credentials: user })).rejects.toThrow('Authentication failed')
    expect(server.received).toEqual([`octo:${TOKEN}`])
    expect(user.questions).toEqual([])
  })

  it('leaves the first word to the credential helper of the user', async () => {
    const server = await serve({ accept: ['helper:saved'] })
    user.accounts = [account(server.host)]
    const repo = await initRepo(tempDir('gm-repo-'))
    await git(repo, 'remote', 'add', 'origin', `${server.origin}/team.git`)
    await git(repo, 'config', 'credential.helper', '!f() { test "$1" = get && printf "username=helper\\npassword=saved\\n"; }; f')
    expect(await fetchRemote(repo, { credentials: user })).toMatchObject({ outcome: 'done' })
    expect(server.received).toEqual(['helper:saved'])
    expect(user.questions).toEqual([])
  })

  it('withdraws the question when the operation is cancelled, and does not take the wait for a stalled network', async () => {
    const server = await serve()
    user.silent = true
    const cancel = new AbortController()
    const done = cloneRepository(`${server.origin}/team.git`, join(tempDir('gm-clone-'), 'x'), {
      credentials: user,
      signal: cancel.signal,
      idleTimeoutMs: 1500
    })
    await expect.poll(() => user.questions.length, { timeout: 10_000 }).toBe(1)
    await new Promise((resolve) => setTimeout(resolve, 2000))
    expect(user.signals[0]!.aborted).toBe(false)
    cancel.abort()
    expect(await done).toEqual({ outcome: 'cancelled' })
    expect(user.signals[0]!.aborted).toBe(true)
  })

  it('ends with the app: quitting stops a fetch that waits for an answer', async () => {
    const server = await serve()
    const repo = await initRepo(tempDir('gm-repo-'))
    await git(repo, 'remote', 'add', 'origin', `${server.origin}/team.git`)
    user.silent = true
    const done = fetchRemote(repo, { credentials: user })
    await expect.poll(() => user.questions.length, { timeout: 10_000 }).toBe(1)
    try {
      expect(closeGitForQuit()).toEqual([])
      expect(await done).toEqual({ outcome: 'cancelled' })
      expect(user.signals[0]!.aborted).toBe(true)
    } finally {
      reopenWrites()
    }
  })
})
