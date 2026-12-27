import { describe, expect, it } from 'vitest'
import { redactGitArgs, redactText, redactValue } from '../src/shared/log-redaction'

describe('redactText', () => {
  it.each([
    ['https://user:secret@github.com/org/repo.git', 'https://***@github.com/org/repo.git'],
    ['https://tok3n@gitlab.example.com:8443/a/b.git', 'https://***@gitlab.example.com:8443/a/b.git'],
    ['https://user:p@ss@host/x', 'https://***@host/x'],
    ['ssh://git@host:22/repo', 'ssh://***@host:22/repo'],
    ['https://host/api?private_token=abc123&page=2', 'https://host/api?private_token=***&page=2'],
    ['remote: ghp_abcDEF123 rejected', 'remote: ghp_*** rejected'],
    ['github_pat_11ABC_defGHI', 'github_pat_***'],
    ['glpat-abc_DEF-123', 'glpat-***'],
    ['glpat-abc-def.01.x', 'glpat-***'],
    ['ATATT3xFfGF0abc-_=1', 'ATATT***'],
    ['got Bearer abc.def-ghi here', 'got Bearer *** here'],
    ['Authorization: Basic dXNlcjpwYXNz', 'Authorization: ***'],
    ['PRIVATE-TOKEN: abc\nnext line', 'PRIVATE-TOKEN: ***\nnext line']
  ])('%s', (text, expected) => {
    expect(redactText(text)).toBe(expected)
  })

  it.each([
    'https://github.com/org/repo.git',
    'https://host/path/file@v2',
    'git@github.com:org/repo.git',
    "fatal: couldn't find remote ref feature/login",
    'C:\\Users\\me\\repo'
  ])('leaves %s', (text) => {
    expect(redactText(text)).toBe(text)
  })
})

describe('redactGitArgs', () => {
  it.each<[string[], string[]]>([
    [['commit', '-m', 'my secret plan'], ['commit', '-m', '<message, 14 characters>']],
    [['commit', '-am', 'abc', '--', '-m', 'file'], ['commit', '-am', '<message, 3 characters>', '--', '-m', 'file']],
    [['commit', '--message=abc'], ['commit', '--message=<message, 3 characters>']],
    [['commit', '-mabc'], ['commit', '-m<message, 3 characters>']],
    [['-c', 'user.name=x', 'commit', '-m', 'abc'], ['-c', 'user.name=x', 'commit', '-m', '<message, 3 characters>']],
    [['stash', 'push', '-u', '-m', 'abc'], ['stash', 'push', '-u', '-m', '<message, 3 characters>']],
    [['tag', '-a', '-m', 'abc', 'v1', 'HEAD'], ['tag', '-a', '-m', '<message, 3 characters>', 'v1', 'HEAD']],
    // Not messages: a parent number and a rename.
    [['cherry-pick', '-m', '1', 'abc'], ['cherry-pick', '-m', '1', 'abc']],
    [['branch', '-m', 'old', 'new'], ['branch', '-m', 'old', 'new']],
    [['commit', '-F', '-'], ['commit', '-F', '-']],
    [['-c', 'http.extraHeader=X-Key: abc def', 'fetch'], ['-c', 'http.extraHeader=***', 'fetch']],
    [
      ['-c', 'http.https://u:p@host/.extraheader=Authorization: Basic abc', 'fetch'],
      ['-c', 'http.https://***@host/.extraheader=***', 'fetch']
    ],
    [['config', 'http.extraheader', 'X-Key: abc'], ['config', 'http.extraheader', '***']],
    [['clone', 'https://user:pw@host/r.git', 'C:\\r'], ['clone', 'https://***@host/r.git', 'C:\\r']]
  ])('%j', (args, expected) => {
    expect(redactGitArgs(args)).toEqual(expected)
  })
})

it('redacts strings nested in details', () => {
  expect(redactValue({ a: ['ghp_abc'], b: { c: 'https://t@h/' }, n: 1, z: null })).toEqual({
    a: ['ghp_***'],
    b: { c: 'https://***@h/' },
    n: 1,
    z: null
  })
})
