import { afterEach, describe, expect, it, vi } from 'vitest'
import { connectWithToken, listRemoteRepos } from '../src/main/providers'
import { setHostFetch } from '../src/main/providers/http'

afterEach(() => setHostFetch())

const json = (body: unknown, headers: Record<string, string> = {}): Response =>
  new Response(JSON.stringify(body), { status: 200, headers })
const redirect = (location: string, status = 302): Response => new Response(null, { status, headers: { location } })

const connect = (baseUrl = 'git.example.org'): ReturnType<typeof connectWithToken> =>
  connectWithToken('gitlab', 'glpat-x', undefined, { baseUrl })

describe('redirects', () => {
  it.each([301, 302, 303, 307, 308])('follows a %i on the same origin with the token', async (status) => {
    const calls: Array<[string, string]> = []
    setHostFetch(async (url, init) => {
      calls.push([url, init.headers['PRIVATE-TOKEN']!])
      return url.endsWith('/v4/user') ? redirect('/moved/user', status) : json({ id: 7, username: 'me' })
    })
    const { account } = await connect()
    expect(account.username).toBe('me')
    expect(calls).toEqual([
      ['https://git.example.org/api/v4/user', 'glpat-x'],
      ['https://git.example.org/moved/user', 'glpat-x']
    ])
  })

  it.each([
    'https://elsewhere.example.net/api/v4/user',
    '//elsewhere.example.net/',
    'http://git.example.org/api/v4/user',
    'https://git.example.org:8443/api/v4/user',
    'https://git.example.org.evil.test/'
  ])('stops at %s and never requests it', async (location) => {
    const fetchMock = vi.fn(async () => redirect(location))
    setHostFetch(fetchMock)
    await expect(connect()).rejects.toThrow(
      'git.example.org redirected the request to another site; the token was not sent there.'
    )
    expect(fetchMock).toHaveBeenCalledOnce()
  })

  it('checks every redirect of a chain', async () => {
    const calls: string[] = []
    setHostFetch(async (url) => {
      calls.push(url)
      return redirect(calls.length === 1 ? '/next' : 'https://elsewhere.example.net/')
    })
    await expect(connect()).rejects.toThrow(/another site/)
    expect(calls).toEqual(['https://git.example.org/api/v4/user', 'https://git.example.org/next'])
  })

  it('gives up on a loop, under one time limit', async () => {
    const signals = new Set<AbortSignal>()
    const fetchMock = vi.fn(async (url: string, init: { signal: AbortSignal }) => {
      signals.add(init.signal)
      return redirect(url)
    })
    setHostFetch(fetchMock)
    await expect(connect()).rejects.toThrow('git.example.org redirected the request too many times.')
    expect(fetchMock).toHaveBeenCalledTimes(6)
    expect(signals.size).toBe(1)
  })

  it('reports a redirect that leads nowhere by its status', async () => {
    setHostFetch(async () => new Response(null, { status: 302 }))
    await expect(connect()).rejects.toThrow('GitLab auth failed at git.example.org (302)')
  })
})

describe('response validation', () => {
  it('says when the host answers with a web page', async () => {
    setHostFetch(async () => new Response('<html>Sign in</html>', { status: 200 }))
    await expect(connect()).rejects.toThrow('GitLab auth failed at git.example.org: git.example.org did not answer with JSON.')
  })

  it.each([
    ['github', { login: 'octo' }, 'api.github.com sent an unexpected response (check "id").'],
    ['gitlab', { id: 1 }, 'gitlab.com sent an unexpected response (check "username").'],
    ['bitbucket', [], 'api.bitbucket.org sent an unexpected response.']
  ] as const)('names what is wrong with a %s user', async (provider, body, message) => {
    setHostFetch(async () => json(body))
    await expect(connectWithToken(provider, 'token', 'me@example.com')).rejects.toThrow(message)
  })

  it('names what is wrong with a repository list', async () => {
    const account = (provider: 'github' | 'gitlab' | 'bitbucket') =>
      ({ id: 'x', provider, username: 'x', displayName: 'X', host: 'x' }) as const
    setHostFetch(async () => json({ message: 'maintenance' }))
    await expect(listRemoteRepos(account('github'), 't')).rejects.toThrow(/GitHub repos failed: .*unexpected response/)
    await expect(listRemoteRepos(account('gitlab'), 't')).rejects.toThrow(/GitLab repos failed: .*unexpected response/)
    await expect(listRemoteRepos(account('bitbucket'), 't', 'e')).rejects.toThrow(/\(check "values"\)/)
    setHostFetch(async () => json([{ id: 1, name: 'p' }]))
    await expect(listRemoteRepos(account('gitlab'), 't')).rejects.toThrow('(check "0.path_with_namespace")')
  })

  it('names the first of several wrong fields', async () => {
    setHostFetch(async () => json({ id: 'x', login: 1, name: 2 }))
    await expect(connectWithToken('github', 'token')).rejects.toThrow('unexpected response (check "id").')
    setHostFetch(async () => json({ id: 1, name: 2 }))
    await expect(connectWithToken('github', 'token')).rejects.toThrow('unexpected response (check "login").')
  })

  it('accepts a Bitbucket answer without its optional parts', async () => {
    setHostFetch(async (url) =>
      url.endsWith('/user')
        ? json({ uuid: '{u}', links: { avatar: null }, extra: 1 })
        : json({
            values: [{ uuid: '{r}', name: 'r', full_name: 't/r', is_private: false, links: { clone: [], html: { href: 'h' } }, mainbranch: null }]
          })
    )
    const { account } = await connectWithToken('bitbucket', 'token', 'me@example.com')
    expect(account).toMatchObject({ id: 'bitbucket:{u}', username: 'me@example.com', displayName: 'me@example.com' })
    expect(account.avatarUrl).toBeUndefined()
    expect(await listRemoteRepos(account, 'token', 'me@example.com')).toEqual([
      {
        id: '{r}', name: 'r', fullName: 't/r', description: null, private: false,
        cloneUrlHttps: '', cloneUrlSsh: '', defaultBranch: 'main', webUrl: 'h'
      }
    ])
  })

  it('accepts what hosts leave empty and ignores fields it does not know', async () => {
    setHostFetch(async (url) =>
      url.endsWith('/user')
        ? json({ id: 1, username: 'me', name: null, avatar_url: null, extra: { a: 1 } })
        : json([{ id: 3, name: 'p', path_with_namespace: 't/p', default_branch: null, web_url: 'https://git.example.org/t/p', extra: 1 }])
    )
    const { account } = await connect()
    expect(account.avatarUrl).toBeUndefined()
    expect(await listRemoteRepos(account, 't')).toEqual([
      {
        id: '3',
        name: 'p',
        fullName: 't/p',
        description: null,
        private: true,
        cloneUrlHttps: '',
        cloneUrlSsh: '',
        defaultBranch: 'main',
        webUrl: 'https://git.example.org/t/p'
      }
    ])
  })
})
