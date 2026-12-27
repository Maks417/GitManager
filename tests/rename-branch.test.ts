import { writeFileSync } from 'fs'
import { join } from 'path'
import { describe, expect, it } from 'vitest'
import { runGit } from '../src/git-worker/git-runner'
import { addWorktree, getBranches, renameBranch } from '../src/git-worker/operations'
import { branchNameConflict } from '../src/git-worker/ops/branch-names'
import { git, initRepo, trackTempDirs } from './helpers/git-fixture'

const tempDir = trackTempDirs()
const repo = (): Promise<string> => initRepo(tempDir('gm-rename-'))
const names = async (dir: string): Promise<string[]> => (await getBranches(dir)).map((b) => b.name)
const current = async (dir: string): Promise<string> => (await git(dir, 'branch', '--show-current')).trim()

describe('branchNameConflict', () => {
  it.each([
    ['topic', ['main'], null],
    ['topic', ['topic'], /already exists/],
    ['fix/a', ['fix/b'], null],
    ['fix/a', ['fix'], /"fix" is a branch/],
    ['fix', ['fix/a/b'], /already a folder/],
    ['fix/a', ['fix/a/b'], /"fix\/a" is already a folder/]
  ])('%s next to %j', (name, others, expected) => {
    for (const ignoreCase of [true, false]) {
      const conflict = branchNameConflict(name, others, ignoreCase)
      if (expected) expect(conflict).toMatch(expected)
      else expect(conflict).toBeNull()
    }
  })

  it.each([
    ['Topic', 'topic', /"topic" already exists.*upper and lower case/],
    ['Fix/a', 'fix/b', /folder "fix" already exists/],
    ['fix/UI/a', 'fix/ui/b', /folder "fix\/ui" already exists/],
    ['FIX', 'fix/b', /already a folder/],
    ['FIX/a', 'fix', /"fix" is a branch/]
  ])('%s next to %s only where case is ignored', (name, other, expected) => {
    expect(branchNameConflict(name, [other], true)).toMatch(expected)
    expect(branchNameConflict(name, [other], false)).toBeNull()
  })
})

describe('renameBranch', () => {
  it('renames the current branch and another one', async () => {
    const dir = await repo()
    await git(dir, 'branch', 'topic')
    await renameBranch(dir, 'topic', 'fix/café #1')
      .then(() => expect.unreachable(), (err: Error) => expect(err.message).toBe('"fix/café #1" is not a valid branch name.'))
    await renameBranch(dir, 'topic', 'fix/café#1')
    await renameBranch(dir, 'main', 'trunk')
    expect(await names(dir)).toEqual(['fix/café#1', 'trunk'])
    expect(await current(dir)).toBe('trunk')
    // A branch may move into a folder of its own old name, and back.
    await renameBranch(dir, 'trunk', 'trunk/next')
    await renameBranch(dir, 'trunk/next', 'trunk')
    expect(await current(dir)).toBe('trunk')
  }, 30000)

  it('renames the branch of a repository without commits', async () => {
    const dir = await initRepo(tempDir('gm-rename-'), { initialCommit: false })
    await renameBranch(dir, 'main', 'trunk')
    expect(await current(dir)).toBe('trunk')
  }, 30000)

  it('keeps tracking the branch of the old name', async () => {
    const dir = await repo()
    const remote = tempDir('gm-rename-remote-')
    await git(remote, 'init', '--bare', '-b', 'main')
    await git(dir, 'remote', 'add', 'origin', remote)
    await git(dir, 'push', '-u', 'origin', 'main')
    await renameBranch(dir, 'main', 'trunk')
    expect(await getBranches(dir)).toMatchObject([{ name: 'trunk', current: true, upstream: 'origin/main' }])
    expect((await git(remote, 'branch', '--format=%(refname:short)')).trim()).toBe('main')
  }, 30000)

  it('changes only the case of a name, loose or packed, checked out or not', async () => {
    const dir = await repo()
    await git(dir, 'branch', 'topic')
    await git(dir, 'config', 'branch.topic.description', 'kept')
    await renameBranch(dir, 'topic', 'Topic')
    await renameBranch(dir, 'main', 'MAIN')
    expect(await names(dir)).toEqual(['MAIN', 'Topic'])
    expect(await current(dir)).toBe('MAIN')
    expect(await git(dir, 'config', 'branch.Topic.description')).toBe('kept\n')
    await git(dir, 'pack-refs', '--all')
    await renameBranch(dir, 'Topic', 'topic')
    await renameBranch(dir, 'MAIN', 'main')
    expect(await names(dir)).toEqual(['main', 'topic'])
    expect(await git(dir, 'status', '--short', '--branch')).toBe('## main\n')
    // The folder's case too, while no other branch is in it.
    await renameBranch(dir, 'topic', 'fix/a')
    await renameBranch(dir, 'fix/a', 'Fix/a')
    expect(await names(dir)).toEqual(['Fix/a', 'main'])
  }, 60000)

  it('refuses names that are taken, invalid or stand for something else', async () => {
    const dir = await repo()
    await git(dir, 'branch', 'topic')
    await git(dir, 'branch', 'fix/a')
    // As on Windows and macOS, whatever this test runs on.
    await git(dir, 'config', 'core.ignorecase', 'true')
    await expect(renameBranch(dir, 'topic', 'main')).rejects.toThrow('A branch named "main" already exists.')
    await expect(renameBranch(dir, 'topic', 'Main')).rejects.toThrow(/"main" already exists.*upper and lower case/)
    await expect(renameBranch(dir, 'topic', 'Fix/b')).rejects.toThrow(/folder "fix" already exists/)
    await expect(renameBranch(dir, 'topic', 'fix')).rejects.toThrow(/already a folder/)
    for (const bad of ['a b', 'a..b', '-f', '--force', 'HEAD', '@', '@{-1}', 'x.lock', 'x/', 'a\nb', 'a\0b']) {
      await expect(renameBranch(dir, 'topic', bad), bad).rejects.toThrow(/is not a valid branch name/)
    }
    await expect(renameBranch(dir, '--force', 'x')).rejects.toThrow(/Invalid branch name/)
    await expect(renameBranch(dir, 'gone', 'x')).rejects.toThrow('There is no branch "gone" any more.')
    expect(await names(dir)).toEqual(['fix/a', 'main', 'topic'])
  }, 60000)

  it('renames a branch another worktree has checked out, which follows', async () => {
    const dir = await repo()
    await git(dir, 'branch', 'topic')
    const wt = await addWorktree(dir, { path: join(tempDir('gm-rename-wt-'), 'wt'), branch: 'topic' })
    await renameBranch(dir, 'topic', 'fix/typo')
    expect(await current(wt)).toBe('fix/typo')
    await renameBranch(dir, 'fix/typo', 'fix/Typo')
    expect(await current(wt)).toBe('fix/Typo')
    expect(await git(wt, 'status', '--porcelain')).toBe('')
    // And from the worktree, the branch of the main one.
    await renameBranch(wt, 'main', 'trunk')
    expect(await current(dir)).toBe('trunk')
  }, 30000)

  it('says in plain words that a branch is being rebased', async () => {
    const dir = await repo()
    const parent = tempDir('gm-rename-wt-')
    const change = async (at: string, text: string): Promise<void> => {
      writeFileSync(join(at, 'README.md'), text)
      await git(at, 'commit', '-am', text)
    }
    await git(dir, 'branch', 'topic')
    await change(dir, 'ours')
    const wt = await addWorktree(dir, { path: join(parent, 'wt'), branch: 'topic' })
    await change(wt, 'theirs')
    expect((await runGit({ cwd: wt, args: ['rebase', 'main'] })).code).not.toBe(0)

    await expect(renameBranch(wt, 'topic', 'other')).rejects.toThrow(
      '"topic" is being rebased. Finish or abort the rebase, then rename the branch.'
    )
    await expect(renameBranch(dir, 'topic', 'Topic')).rejects.toThrow(/"topic" is being rebased in the worktree at .*wt\. Finish/)
    expect(await names(dir)).toEqual(['main', 'topic'])
  }, 30000)
})
