import { describe, expect, it } from 'vitest'
import { requestPageFor, requestPageOf, requestPageUrl } from '../src/renderer/src/logic/request-page'
import { parseRemotes } from '../src/git-worker/ops/remotes'

const OWN = [{ provider: 'gitlab' as const, baseUrl: 'https://git.example.org:8443/gitlab' }]
const url = (remote: string, branch = 'topic', accounts: Parameters<typeof requestPageUrl>[2] = []): string | null =>
  requestPageUrl(remote, branch, accounts)?.url ?? null

const GITHUB = 'https://github.com/owner/repo/pull/new/topic'
const GITLAB = 'https://gitlab.com/team/sub/repo/-/merge_requests/new?merge_request%5Bsource_branch%5D=topic'
const BITBUCKET = 'https://bitbucket.org/team/repo/pull-requests/new?source=topic'

describe('requestPageUrl', () => {
  it.each([
    ['https://github.com/owner/repo.git', GITHUB],
    ['https://github.com/owner/repo', GITHUB],
    ['https://github.com/owner/repo.git/', GITHUB],
    ['https://GitHub.com/owner/repo/', GITHUB],
    ['http://github.com/owner/repo.git', GITHUB],
    ['git@github.com:owner/repo.git', GITHUB],
    ['git@github.com:/owner/repo.git', GITHUB],
    ['github.com:owner/repo', GITHUB],
    ['ssh://git@github.com/owner/repo.git', GITHUB],
    ['ssh://git@github.com:22/owner/repo', GITHUB],
    ['ssh://git@ssh.github.com:443/owner/repo.git', GITHUB],
    ['git@gitlab.com:team/sub/repo.git', GITLAB],
    ['https://gitlab.com/team/sub/repo.git', GITLAB],
    ['ssh://git@altssh.gitlab.com:443/team/sub/repo.git', GITLAB],
    ['https://me@bitbucket.org/team/repo.git', BITBUCKET],
    ['git@bitbucket.org:team/repo.git', BITBUCKET]
  ])('%s', (remote, expected) => {
    expect(url(remote)).toBe(expected)
  })

  it('uses the word of the host', () => {
    expect(requestPageUrl('git@github.com:o/r', 'x', [])?.noun).toBe('pull request')
    expect(requestPageUrl('git@bitbucket.org:o/r', 'x', [])?.noun).toBe('pull request')
    expect(requestPageUrl('git@gitlab.com:o/r', 'x', [])?.noun).toBe('merge request')
  })

  it.each([
    ['feature/login', 'feature/login', 'feature%2Flogin'],
    ['fix#12', 'fix%2312', 'fix%2312'],
    ['a&b=c?d', 'a%26b%3Dc%3Fd', 'a%26b%3Dc%3Fd'],
    ['100%', '100%25', '100%25'],
    ['with space', 'with%20space', 'with%20space'],
    ['größe/日本', 'gr%C3%B6%C3%9Fe/%E6%97%A5%E6%9C%AC', 'gr%C3%B6%C3%9Fe%2F%E6%97%A5%E6%9C%AC']
  ])('encodes the branch %s', (branch, inPath, inQuery) => {
    expect(url('git@github.com:owner/repo', branch)).toBe(`https://github.com/owner/repo/pull/new/${inPath}`)
    expect(url('git@bitbucket.org:team/repo', branch)).toBe(`https://bitbucket.org/team/repo/pull-requests/new?source=${inQuery}`)
    expect(url('git@gitlab.com:team/repo', branch)).toMatch(new RegExp(`source_branch%5D=${inQuery}$`))
  })

  it.each([
    'https://example.com/owner/repo.git',
    'https://gitlab.example.com/team/repo.git',
    'https://github.com.example.net/owner/repo.git',
    'https://github.com@example.net/owner/repo.git',
    'https://github.com:8443/owner/repo.git',
    'https://ssh.github.com/owner/repo.git',
    'https://github.com/owner',
    'https://github.com/owner/repo/extra',
    'https://github.com/owner/..',
    'https://github.com/owner/repo?x=1',
    'https://github.com/owner/repo#x',
    'https://github.com/own%2Fer/repo',
    'https://github.com\\@example.net/owner/repo',
    'git@github.com:owner/../repo',
    'git@github.com:owner/re po',
    'git@github-work:owner/repo.git',
    'git@constructor:owner/repo.git',
    'javascript:alert(1)//github.com/owner/repo',
    'file://github.com/owner/repo',
    'ext::sh -c true github.com/owner/repo',
    'git://github.com/owner/repo.git',
    'C:\\work\\repo',
    'C:/work/repo',
    '/srv/git/repo.git',
    '../repo.git',
    'https://',
    ''
  ])('has no page for %s', (remote) => {
    expect(url(remote)).toBeNull()
  })

  it('leaves out a user name and a token', () => {
    expect(url('https://me:ghp_secret@github.com/owner/repo.git')).toBe(GITHUB)
  })

  it('knows a self-managed GitLab only by the exact host of a connected account', () => {
    const page = 'https://git.example.org:8443/gitlab/team/repo/-/merge_requests/new?merge_request%5Bsource_branch%5D=topic'
    expect(url('https://git.example.org:8443/gitlab/team/repo.git', 'topic', OWN)).toBe(page)
    expect(url('https://x:token@git.example.org:8443/gitlab/team/repo.git', 'topic', OWN)).toBe(page)
    expect(url('git@git.example.org:team/repo.git', 'topic', OWN)).toBe(page)
    expect(url('ssh://git@git.example.org:2222/team/repo.git', 'topic', OWN)).toBe(page)
    for (const other of [
      'https://git.example.org/gitlab/team/repo.git',
      'https://git.example.org:8443/other/team/repo.git',
      'https://git.example.org:8443/gitlab/repo.git',
      'git@sub.git.example.org:team/repo.git',
      'git@example.org:team/repo.git'
    ]) {
      expect(url(other, 'topic', OWN), other).toBeNull()
    }
    expect(url('git@git.example.org:team/repo.git')).toBeNull()
  })

  it('does not guess between two instances, nor use an address that is not https', () => {
    const second = { provider: 'gitlab' as const, baseUrl: 'https://git.example.org' }
    expect(url('git@git.example.org:team/repo.git', 'topic', [...OWN, ...OWN])).not.toBeNull()
    expect(url('git@git.example.org:team/repo.git', 'topic', [...OWN, second])).toBeNull()
    for (const baseUrl of ['http://git.example.org', 'javascript://git.example.org', 'https://a:b@git.example.org']) {
      expect(url('git@git.example.org:team/repo.git', 'topic', [{ provider: 'gitlab', baseUrl }]), baseUrl).toBeNull()
    }
    // Only GitLab can be self-managed here.
    expect(url('git@git.example.org:team/repo.git', 'topic', [{ provider: 'github', baseUrl: 'https://git.example.org' }])).toBeNull()
  })
})

const remoteBranch = (name: string, isDefault?: true) => ({
  name,
  remote: name.split('/')[0]!,
  shortName: name.slice(name.indexOf('/') + 1),
  sha: '1'.repeat(40),
  ...(isDefault ? { isDefault } : {})
})

describe('requestPageFor and requestPageOf', () => {
  const context = {
    remotes: [{ name: 'origin', url: 'https://github.com/owner/repo.git' }],
    remoteBranches: [remoteBranch('origin/main', true), remoteBranch('origin/topic')],
    accounts: []
  }

  it('has a page for a branch that is not the default one', () => {
    expect(requestPageFor({ remote: 'origin', branch: 'new' }, context)?.url).toMatch(/\/new$/)
    expect(requestPageFor({ remote: 'origin', branch: 'main' }, context)).toBeNull()
    expect(requestPageFor({ remote: 'fork', branch: 'new' }, context)).toBeNull()
  })

  it('has none for the only branch of a remote', () => {
    expect(requestPageFor({ remote: 'origin', branch: 'main' }, { ...context, remoteBranches: [] })).toBeNull()
    const only = [remoteBranch('origin/main')]
    expect(requestPageFor({ remote: 'origin', branch: 'main' }, { ...context, remoteBranches: only })).toBeNull()
  })

  it('goes where pushes go', () => {
    const remotes = [{ name: 'origin', url: 'https://github.com/owner/repo.git', pushUrl: 'git@github.com:me/repo.git' }]
    expect(requestPageFor({ remote: 'origin', branch: 'x' }, { ...context, remotes })?.url).toBe('https://github.com/me/repo/pull/new/x')
  })

  it('follows the upstream of a branch, under its name there', () => {
    expect(requestPageOf({ upstream: 'origin/topic' }, context)?.url).toBe(GITHUB)
    expect(requestPageOf({ upstream: 'origin/main' }, context)).toBeNull()
    expect(requestPageOf({ upstream: 'origin/merged-and-gone' }, context)).toBeNull()
    expect(requestPageOf({ upstream: 'main' }, context)).toBeNull()
    expect(requestPageOf({ upstream: null }, context)).toBeNull()
    expect(requestPageOf(null, context)).toBeNull()
  })
})

describe('parseRemotes', () => {
  it('names a push address only when it is another one', () => {
    const output = [
      'fork\tgit@github.com:me/r.git (fetch)',
      'fork\tgit@github.com:me/r.git (push)',
      'origin\thttps://github.com/o/r.git (fetch) [blob:none]',
      'origin\tgit@github.com:o/r.git (push)',
      'origin\tgit@example.com:mirror.git (push)',
      ''
    ].join('\n')
    expect(parseRemotes(output)).toEqual([
      { name: 'fork', url: 'git@github.com:me/r.git' },
      { name: 'origin', url: 'https://github.com/o/r.git', pushUrl: 'git@github.com:o/r.git' }
    ])
  })
})
