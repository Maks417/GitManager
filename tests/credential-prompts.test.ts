import { EventEmitter } from 'events'
import { describe, expect, it, vi } from 'vitest'
import type { CredentialQuestion } from '../src/shared/credentials'
import { CredentialAnswerSchema, IpcChannels, type CredentialPrompt, type ProviderAccount } from '../src/shared/ipc'
import type { ProviderId } from '../src/shared/providers'
import { createCredentialPrompts, remoteHost, type CredentialSubject } from '../src/main/credential-prompts'
import { accountFor, accountHost } from '../src/main/git-sign-in'
import { describeCredentialPrompt } from '../src/renderer/src/logic/credential-prompt'

vi.mock('electron', () => ({ app: { getPath: () => '', getAppPath: () => '' }, safeStorage: {}, utilityProcess: {} }))

const account = (provider: ProviderId, username: string, host: string, baseUrl?: string): ProviderAccount => ({
  id: `${provider}:${username}@${host}`, provider, username, displayName: username, host, ...(baseUrl ? { baseUrl } : {})
})
const octo = account('github', 'octo', 'github.com')
const lab = account('gitlab', 'lena', 'git.example.com:8443/gitlab', 'https://git.example.com:8443/gitlab')
const bucket = account('bitbucket', 'bea', 'bitbucket.org')

const question = (partial: Partial<CredentialQuestion> = {}): CredentialQuestion => ({
  kind: 'password', protocol: 'https', host: 'github.com', username: 'octo', keyPath: null, text: 'Password: ',
  rejected: null, tokenAllowed: true, interactive: true, ...partial
})
const answerOf = (accounts: ProviderAccount[], partial: Partial<CredentialQuestion>) => {
  const match = accountFor(accounts, question(partial))
  return match && [match.account.username, match.answer]
}

describe('which account answers', () => {
  it('uses the user name each host wants with a token', () => {
    const accounts = [octo, lab, bucket]
    expect(answerOf(accounts, { kind: 'username', username: null })).toEqual(['octo', { username: 'octo' }])
    expect(answerOf(accounts, { kind: 'username', username: null, host: 'git.example.com:8443' })).toEqual(['lena', { username: 'lena' }])
    expect(answerOf(accounts, { kind: 'username', username: null, host: 'bitbucket.org' })).toEqual([
      'bea', { username: 'x-bitbucket-api-token-auth' }
    ])
    expect(answerOf(accounts, { host: 'bitbucket.org', username: 'x-bitbucket-api-token-auth' })).toEqual(['bea', 'token'])
    expect(answerOf(accounts, { host: 'bitbucket.org', username: 'bea' })).toEqual(['bea', 'token'])
    expect(answerOf(accounts, { username: 'Octo' })).toEqual(['octo', 'token'])
  })

  it.each([
    { host: 'evil-github.com' }, { host: 'api.github.com' }, { host: 'github.com.evil.example' }, { host: 'github.com:8443' }, { host: null },
    { host: 'git.example.com', username: 'lena' }, { protocol: 'http' as const }, { protocol: 'ssh' as const }, { username: 'someone' },
    { username: null }, { tokenAllowed: false }, { kind: 'other' as const }, { kind: 'ssh-password' as const }
  ])('never gives a token to %j', (partial) => {
    expect(answerOf([octo, lab], partial)).toBeNull()
  })

  it('leaves the choice between two accounts of a host to the user', () => {
    const accounts = [octo, account('github', 'work', 'github.com')]
    expect(answerOf(accounts, { kind: 'username', username: null })).toBeNull()
    expect(answerOf(accounts, { username: 'work' })).toEqual(['work', 'token'])
  })

  it('knows the hosts of accounts and remotes', () => {
    expect([octo, lab, bucket].map(accountHost)).toEqual(['github.com', 'git.example.com:8443', 'bitbucket.org'])
    expect(accountHost(account('gitlab', 'x', 'h', 'http://plain.example'))).toBeNull()
    expect(
      ['https://u:p@GitHub.com:443/a.git', 'http://h:8080/a', 'git@example.com:a/b.git', 'ssh://git@example.com:22/a', '/srv/a.git', 'C:\\a\\b', 'C:/a'].map(remoteHost)
    ).toEqual(['github.com', 'h:8080', 'example.com', 'example.com', null, null, null])
  })
})

class FakeWindow extends EventEmitter {
  destroyed = false
  sent: { channel: string; payload: unknown }[] = []
  constructor(public id: number) {
    super()
  }
  isDestroyed = (): boolean => this.destroyed
  send(channel: string, payload: unknown): void {
    this.sent.push({ channel, payload })
  }
  prompt(index = 0): CredentialPrompt {
    return this.sent.filter(({ channel }) => channel === IpcChannels.git.onCredentialPrompt)[index]!.payload as CredentialPrompt
  }
}

describe('asking in the window', () => {
  const subject: CredentialSubject = {
    repoPath: '/work/app', kind: 'fetch',
    remotes: async () => [{ name: 'origin', urls: ['https://github.com/a/app.git'] }, { name: 'backup', urls: ['git@example.com:app.git'] }]
  }
  const setUp = (accounts: ProviderAccount[] = [], interactive = true) => {
    const token = vi.fn(() => 'the-token')
    const prompts = createCredentialPrompts({ accounts: () => accounts, token })
    const window = new FakeWindow(1)
    const over = new AbortController()
    const credentials = prompts.forOperation(window as unknown as Electron.WebContents, subject, interactive)
    return { prompts, window, over, token, ask: (partial = {}) => credentials.ask(question(partial), over.signal) }
  }

  it('answers from the account without showing anything', async () => {
    const { ask, window } = setUp([octo])
    expect(await ask()).toEqual({ from: 'account', value: 'the-token' })
    expect(window.sent).toEqual([])
  })

  it('shows the repository and remote it knows, and takes one answer from that window', async () => {
    const { ask, window, prompts } = setUp()
    const reply = ask()
    await vi.waitFor(() => expect(window.sent).toHaveLength(1))
    const prompt = window.prompt()
    expect(prompt).toMatchObject({ repoPath: '/work/app', operation: 'fetch', remotes: ['origin'], knownHost: true, host: 'github.com' })
    prompts.answer({ id: 2 }, { id: prompt.id, answer: 'from elsewhere' })
    prompts.answer(window, { id: 'unknown', answer: 'x' })
    prompts.answer(window, { id: prompt.id, answer: 'secret' })
    prompts.answer(window, { id: prompt.id, answer: 'late' })
    expect(await reply).toEqual({ from: 'user', value: 'secret' })
    expect(window.eventNames()).toEqual([])
  })

  it('tells a cancelled question from one that nobody can answer', async () => {
    const { ask, window, prompts, over } = setUp()
    const cancelled = ask()
    await vi.waitFor(() => expect(window.sent).toHaveLength(1))
    prompts.answer(window, { id: window.prompt().id, answer: null })
    expect(await cancelled).toEqual({ from: 'cancelled' })

    // The operation ends: the dialog goes away.
    const ended = ask()
    await vi.waitFor(() => expect(window.sent).toHaveLength(2))
    over.abort()
    expect(await ended).toEqual({ from: 'nobody' })
    expect(window.sent.at(-1)).toEqual({ channel: IpcChannels.git.onCredentialDone, payload: window.prompt(1).id })
  })

  it.each(['destroyed', 'render-process-gone', 'did-navigate'])('gives up at once when the window is gone (%s)', async (event) => {
    const { ask, window } = setUp()
    const reply = ask()
    await vi.waitFor(() => expect(window.sent).toHaveLength(1))
    window.emit(event)
    expect(await reply).toEqual({ from: 'nobody' })
    window.destroyed = true
    expect(await ask()).toEqual({ from: 'nobody' })
  })

  it('opens no dialog for work that is not interactive, but still uses a token', async () => {
    const { ask, window } = setUp([octo], false)
    expect(await ask({ username: 'someone' })).toEqual({ from: 'nobody' })
    expect(await ask()).toEqual({ from: 'account', value: 'the-token' })
    expect(window.sent).toEqual([])
  })

  it('accepts only one line of a sane length', () => {
    const ok = (answer: unknown): boolean => CredentialAnswerSchema.safeParse({ id: 'a', answer }).success
    expect([ok('päss word'), ok(null), ok('a\nb'), ok('a\0'), ok('x'.repeat(9000)), ok(undefined)]).toEqual([true, true, false, false, false, false])
  })
})

describe('what the dialog says', () => {
  const prompt = (partial: Partial<CredentialPrompt> = {}): CredentialPrompt => ({
    id: '1', kind: 'password', operation: 'fetch', repoPath: '/work/app', remotes: ['origin'], knownHost: true, host: 'github.com',
    username: 'octo', keyPath: null, text: "Password for 'https://octo@github.com': ", insecure: false, rejected: null, accounts: [],
    tokenWithheld: false, ...partial
  })

  it('names what is asked, and hides everything but user names', () => {
    expect(describeCredentialPrompt(prompt())).toMatchObject({ title: 'Password or token for github.com', secret: true, warnings: [], quote: null })
    expect(describeCredentialPrompt(prompt({ kind: 'username' }))).toMatchObject({ title: 'User name for github.com', secret: false })
    expect(describeCredentialPrompt(prompt({ kind: 'other', text: 'Code: ' }))).toMatchObject({ secret: true, quote: 'Code: ' })
    expect(describeCredentialPrompt(prompt({ kind: 'host-key', text: 'SHA256:abc' }))).toMatchObject({ label: null, quote: 'SHA256:abc' })
  })

  it('warns about a refused token, an unexpected host and plain HTTP', () => {
    const warnings = (partial: Partial<CredentialPrompt>): string => describeCredentialPrompt(prompt(partial)).warnings.join('\n')
    expect(warnings({ rejected: 'token' })).toContain('did not accept the token of your connected account')
    expect(warnings({ rejected: 'answer' })).toContain('Try again')
    expect(warnings({ knownHost: false })).toContain('github.com is not the address of a remote of this repository')
    expect(warnings({ knownHost: false, operation: 'clone' })).toContain('github.com is not the address you are cloning from')
    expect(warnings({ knownHost: false, host: null })).toContain('could not be read')
    expect(warnings({ insecure: true })).toContain('not encrypted')
    expect(warnings({ tokenWithheld: true })).toContain('certificate checks')
    expect(describeCredentialPrompt(prompt({ kind: 'username', accounts: ['a', 'b'] })).hint).toContain('a, b')
  })
})
