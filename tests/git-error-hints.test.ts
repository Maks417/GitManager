import { describe, expect, it } from 'vitest'
import { explainError } from '../src/renderer/src/logic/git-error-hints'
import { unwrapIpcError } from '../src/renderer/src/logic/ipc-error'

const SSH_TAIL =
  'fatal: Could not read from remote repository.\n\nPlease make sure you have the correct access rights\nand the repository exists.'

const KNOWN: [string, string, RegExp][] = [
  ['no Git LFS, clean filter', "git-lfs clean -- 'b.bin': line 1: git-lfs: command not found\nerror: external filter 'git-lfs clean -- %f' failed 127\nfatal: b.bin: clean filter 'lfs' failed", /uses Git LFS, which is not installed/],
  ['no Git LFS, on Linux', "git-lfs smudge -- 'b.bin': 1: git-lfs: not found\nfatal: b.bin: smudge filter lfs failed", /uses Git LFS, which is not installed/],
  ['no Git LFS, filter process', 'git-lfs filter-process: line 1: git-lfs: command not found\nfatal: the remote end hung up unexpectedly', /uses Git LFS, which is not installed/],
  ['no Git LFS, hook', "This repository is configured for Git LFS but 'git-lfs' was not found on your path.", /uses Git LFS, which is not installed/],
  ['HTTPS sign-in', "remote: Invalid username or token.\nfatal: Authentication failed for 'https://github.com/o/r.git/'", /could not sign in to github\.com/],
  ['no saved sign-in', "fatal: could not read Username for 'https://gitlab.example.com:8443': terminal prompts disabled", /could not sign in to gitlab\.example\.com:8443/],
  ['401', "fatal: unable to access 'https://host/x.git/': The requested URL returned error: 401", /could not sign in to host/],
  ['403', "remote: Permission to o/r.git denied to someone.\nfatal: unable to access 'https://someone@github.com/o/r.git/': The requested URL returned error: 403", /^github\.com refused access/],
  ['SSH, no permission', `ERROR: Permission to o/r.git denied to someone.\n${SSH_TAIL}`, /refused access/],
  ['SSH key refused', `git@github.com: Permission denied (publickey).\n${SSH_TAIL}`, /^github\.com did not accept your SSH key/],
  ['SSH key and password refused', `git@host: Permission denied (publickey,password).\n${SSH_TAIL}`, /did not accept your SSH key/],
  ['unknown host key', `Host key verification failed.\n${SSH_TAIL}`, /does not know the SSH key/],
  ['changed host key', `@    WARNING: REMOTE HOST IDENTIFICATION HAS CHANGED!     @\nHost key verification failed.\n${SSH_TAIL}`, /not the one this computer saved/],
  ['HTTPS host unknown', "fatal: unable to access 'https://github.com/o/r.git/': Could not resolve host: github.com", /^Could not reach github\.com/],
  ['HTTPS timeout', "fatal: unable to access 'https://github.com/o/r.git/': Failed to connect to github.com port 443 after 21046 ms: Couldn't connect to server", /^Could not reach github\.com/],
  ['SSH host unknown', `ssh: Could not resolve hostname git.example.com: Name or service not known\n${SSH_TAIL}`, /^Could not reach git\.example\.com/],
  ['SSH timeout', `ssh: connect to host github.com port 22: Connection timed out\n${SSH_TAIL}`, /^Could not reach github\.com/],
  ['certificate', "fatal: unable to access 'https://host/x.git/': SSL certificate problem: self-signed certificate", /security certificate of host/],
  ['server error', "fatal: unable to access 'https://host/x.git/': The requested URL returned error: 503", /host has a problem right now \(error 503\)/],
  [
    'push rejected, fetch first',
    "To https://github.com/o/r.git\n ! [rejected]        main -> main (fetch first)\nerror: failed to push some refs to 'https://github.com/o/r.git'\nhint: Updates were rejected because the remote contains work that you do not\nhint: have locally.",
    /Pull first, then push again/
  ],
  [
    'push rejected, non-fast-forward',
    " ! [rejected]        main -> main (non-fast-forward)\nerror: failed to push some refs to 'origin'",
    /Pull first, then push again/
  ],
  [
    'checkout over changes',
    'error: Your local changes to the following files would be overwritten by checkout:\n\tREADME.md\nPlease commit your changes or stash them before you switch branches.\nAborting',
    /Commit or stash them/
  ],
  ['cherry-pick over changes', 'error: your local changes would be overwritten by cherry-pick.\nhint: commit your changes or stash them to proceed.\nfatal: cherry-pick failed', /Commit or stash them/],
  ['rebase with changes', 'error: cannot rebase: You have unstaged changes.\nerror: Please commit or stash them.', /Commit or stash them/],
  ['merge over untracked files', 'error: The following untracked working tree files would be overwritten by merge:\n\ta.txt\nPlease move or remove them before you merge.\nAborting', /not in Git yet/],
  ['index.lock', "fatal: Unable to create 'C:/repo/.git/index.lock': File exists.\n\nAnother git process seems to be running in this repository", /delete C:\/repo\/\.git\/index\.lock\.$/],
  ['no upstream, push', 'fatal: The current branch topic has no upstream branch.\nTo push the current branch and set the remote as upstream, use', /Publish it first/],
  ['no upstream, pull', 'There is no tracking information for the current branch.\nPlease specify which branch you want to merge with.', /Publish it first/],
  ['push, upstream of another name', 'fatal: The upstream branch of your current branch does not match\nthe name of your current branch.  To push to the upstream branch\non the remote, use\n\n    git push origin HEAD:old\n', /different names.*Push to/],
  ['not found, HTTPS', "remote: Repository not found.\nfatal: repository 'https://github.com/o/r.git/' not found", /repository was not found/],
  ['not found, SSH', `ERROR: Repository not found.\n${SSH_TAIL}`, /repository was not found/],
  ['not a repository', `fatal: '/srv/none.git' does not appear to be a git repository\n${SSH_TAIL}`, /repository was not found/]
]

describe('explainError', () => {
  it.each(KNOWN)('%s', (_name, raw, expected) => {
    const explained = explainError(raw)
    expect(explained.text).toMatch(expected)
    expect(explained.text).not.toContain('\n')
    expect(explained.details).toBe(raw)
  })

  it.each([
    'Something went wrong',
    'Branch "topic" has no upstream to pull from. Push it first to publish it.',
    'Repository folder not found: C:\\repo',
    'The remote already has a different tag "v1". Delete it there first, or pick another name.',
    "fatal: ambiguous argument 'x': unknown revision",
    // Output of a hook, which is not Git's own.
    "FAIL tests/net.test.ts\n  Connection timed out\n  Permission denied\nerror: failed to push some refs to 'origin'"
  ])('leaves other messages as they are: %s', (raw) => {
    expect(explainError(raw)).toEqual({ text: raw, details: null })
  })

  it('still says that the commit was made when the push after it failed', () => {
    const raw = "Committed, but the push failed: fatal: Authentication failed for 'https://github.com/o/r.git/'"
    expect(explainError(raw).text).toMatch(/^Committed, but the push failed\. Git could not sign in to github\.com/)
    expect(explainError(raw).details).toBe(raw)
  })
})

describe('unwrapIpcError', () => {
  it.each([
    ["Error invoking remote method 'git:pull': Error: fatal: bad\nline two", 'fatal: bad\nline two'],
    ["Error invoking remote method 'git:pull': TypeError: x is undefined", 'x is undefined'],
    ["Error invoking remote method 'git:pull': no class", 'no class'],
    ['error: pathspec', 'error: pathspec']
  ])('%s', (raw, expected) => {
    expect(unwrapIpcError(raw)).toBe(expected)
  })
})
