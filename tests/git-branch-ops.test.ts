import { mkdtempSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { afterEach, describe, expect, it } from 'vitest'
import { runGit } from '../src/git-worker/git-runner'
import { git } from './helpers/git-fixture'
import {
  checkoutRemoteBranch,
  commit,
  createBranch,
  deleteBranch,
  getBranches,
  getRemoteBranches,
  listStashes,
  loadHistory,
  mergeRef,
  rebaseAbort,
  rebaseContinue,
  rebaseOnto,
  stashApply,
  stashDrop,
  stashPop,
  stashSave
} from '../src/git-worker/operations'

const dirs: string[] = []

async function initRepo(): Promise<string> {
  const dir = mkdtempSync(join(tmpdir(), 'gm-ops-'))
  dirs.push(dir)
  await runGit({ cwd: dir, args: ['init', '-b', 'main'] })
  await runGit({ cwd: dir, args: ['config', 'user.email', 'test@example.com'] })
  await runGit({ cwd: dir, args: ['config', 'user.name', 'Test User'] })
  writeFileSync(join(dir, 'README.md'), '# one\n')
  await runGit({ cwd: dir, args: ['add', 'README.md'] })
  await runGit({ cwd: dir, args: ['commit', '-m', 'Initial commit'] })
  return dir
}

afterEach(() => {
  while (dirs.length) {
    const d = dirs.pop()
    if (d) rmSync(d, { recursive: true, force: true })
  }
})

describe('branch merge rebase stash ops', () => {
  it('creates and deletes a branch', async () => {
    const dir = await initRepo()
    await createBranch(dir, 'feature-x', false)
    let branches = await getBranches(dir)
    expect(branches.some((b) => b.name === 'feature-x')).toBe(true)
    await deleteBranch(dir, 'feature-x', false)
    branches = await getBranches(dir)
    expect(branches.some((b) => b.name === 'feature-x')).toBe(false)
  }, 30000)

  it('refuses a new name that Git would mix up with a branch or folder in another case', async () => {
    const dir = await initRepo()
    await createBranch(dir, 'fix/b', false)
    // As on Windows and macOS, whatever this test runs on.
    await git(dir, 'config', 'core.ignorecase', 'true')
    for (const checkout of [true, false]) {
      await expect(createBranch(dir, 'Fix/a', checkout)).rejects.toThrow(/folder "fix" already exists\. Write it the same way/)
      await expect(createBranch(dir, 'FIX/b', checkout)).rejects.toThrow(/"fix\/b" already exists.*upper and lower case/)
      await expect(createBranch(dir, 'fix/b', checkout)).rejects.toThrow('A branch named "fix/b" already exists.')
      await expect(createBranch(dir, 'fix', checkout)).rejects.toThrow(/already a folder/)
    }
    await createBranch(dir, 'fix/a', true)
    expect((await getBranches(dir)).map((b) => b.name)).toEqual(['fix/a', 'fix/b', 'main'])
  }, 60000)

  it('merges a feature branch cleanly', async () => {
    const dir = await initRepo()
    await createBranch(dir, 'feature', true)
    writeFileSync(join(dir, 'feature.txt'), 'feature\n')
    await runGit({ cwd: dir, args: ['add', 'feature.txt'] })
    await runGit({ cwd: dir, args: ['commit', '-m', 'Add feature'] })
    await git(dir, 'checkout', 'main')
    const result = await mergeRef(dir, 'feature')
    expect(result.conflicts).toEqual([])
    const page = await loadHistory({ repoPath: dir, limit: 20 })
    expect(page.commits.some((c) => c.subject.includes('feature') || c.subject.includes('Merge'))).toBe(true)
  }, 30000)

  it('rebases a branch onto another without conflicts', async () => {
    const dir = await initRepo()
    await createBranch(dir, 'base-line', false)
    writeFileSync(join(dir, 'base.txt'), 'base\n')
    await runGit({ cwd: dir, args: ['add', 'base.txt'] })
    await runGit({ cwd: dir, args: ['commit', '-m', 'Base change'] })
    await createBranch(dir, 'topic', true)
    writeFileSync(join(dir, 'topic.txt'), 'topic\n')
    await runGit({ cwd: dir, args: ['add', 'topic.txt'] })
    await runGit({ cwd: dir, args: ['commit', '-m', 'Topic change'] })
    const result = await rebaseOnto(dir, 'base-line')
    expect(result.conflicts).toEqual([])
  }, 30000)

  it('aborts a conflicting rebase', async () => {
    const dir = await initRepo()
    await createBranch(dir, 'side-a', true)
    writeFileSync(join(dir, 'clash.txt'), 'a\n')
    await runGit({ cwd: dir, args: ['add', 'clash.txt'] })
    await runGit({ cwd: dir, args: ['commit', '-m', 'A'] })
    await git(dir, 'checkout', 'main')
    await createBranch(dir, 'side-b', true)
    writeFileSync(join(dir, 'clash.txt'), 'b\n')
    await runGit({ cwd: dir, args: ['add', 'clash.txt'] })
    await runGit({ cwd: dir, args: ['commit', '-m', 'B'] })
    const result = await rebaseOnto(dir, 'side-a')
    expect(result.conflicts.length).toBeGreaterThan(0)
    await rebaseAbort(dir)
    const continueWouldFail = rebaseContinue(dir)
    await expect(continueWouldFail).rejects.toBeTruthy()
  }, 30000)

  it('lists apply pop and drop stashes', async () => {
    const dir = await initRepo()
    writeFileSync(join(dir, 'wip.txt'), 'wip\n')
    await stashSave(dir, 'my stash')
    let list = await listStashes(dir)
    expect(list.length).toBe(1)
    expect(list[0]!.message).toContain('my stash')
    await stashApply(dir, list[0]!.reflogSelector, list[0]!.sha)
    list = await listStashes(dir)
    expect(list.length).toBe(1)
    await stashDrop(dir, list[0]!.reflogSelector, list[0]!.sha)
    list = await listStashes(dir)
    expect(list.length).toBe(0)

    writeFileSync(join(dir, 'wip2.txt'), 'wip2\n')
    await stashSave(dir, 'second')
    list = await listStashes(dir)
    await stashPop(dir, list[0]!.reflogSelector, list[0]!.sha)
    list = await listStashes(dir)
    expect(list.length).toBe(0)
  }, 30000)

  it('rejects stash before the first commit', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'gm-ops-'))
    dirs.push(dir)
    await runGit({ cwd: dir, args: ['init', '-b', 'main'] })
    await runGit({ cwd: dir, args: ['config', 'user.email', 'test@example.com'] })
    await runGit({ cwd: dir, args: ['config', 'user.name', 'Test User'] })
    writeFileSync(join(dir, 'wip.txt'), 'wip\n')
    await expect(stashSave(dir)).rejects.toThrow(/first commit/i)
  }, 30000)

  it('amends the last commit message', async () => {
    const dir = await initRepo()
    const sha = await commit(dir, 'Amended subject', true)
    expect(sha).toBeTruthy()
    const page = await loadHistory({ repoPath: dir, limit: 5 })
    expect(page.commits[0]!.subject).toBe('Amended subject')
  }, 30000)

  it('lists remote branches and checks them out with tracking', async () => {
    const bare = mkdtempSync(join(tmpdir(), 'gm-bare-'))
    dirs.push(bare)
    await runGit({ cwd: bare, args: ['init', '--bare', '-b', 'main'] })

    const upstream = await initRepo()
    await runGit({ cwd: upstream, args: ['remote', 'add', 'origin', bare] })
    await runGit({ cwd: upstream, args: ['push', '-u', 'origin', 'HEAD'] })
    await createBranch(upstream, 'feature-remote', true)
    writeFileSync(join(upstream, 'feature.txt'), 'feature\n')
    await runGit({ cwd: upstream, args: ['add', 'feature.txt'] })
    await runGit({ cwd: upstream, args: ['commit', '-m', 'Feature commit'] })
    await runGit({ cwd: upstream, args: ['push', '-u', 'origin', 'feature-remote'] })

    const clone = mkdtempSync(join(tmpdir(), 'gm-clone-'))
    dirs.push(clone)
    await runGit({ cwd: tmpdir(), args: ['clone', bare, clone] })
    await runGit({ cwd: clone, args: ['config', 'user.email', 'test@example.com'] })
    await runGit({ cwd: clone, args: ['config', 'user.name', 'Test User'] })

    const remotes = await getRemoteBranches(clone)
    expect(remotes.some((b) => b.name === 'origin/feature-remote')).toBe(true)
    expect(remotes.every((b) => !b.name.endsWith('/HEAD'))).toBe(true)
    const feature = remotes.find((b) => b.shortName === 'feature-remote')
    expect(feature).toMatchObject({ remote: 'origin', shortName: 'feature-remote' })

    await checkoutRemoteBranch(clone, 'origin/feature-remote')
    const locals = await getBranches(clone)
    const localFeature = locals.find((b) => b.name === 'feature-remote')
    expect(localFeature).toBeTruthy()
    expect(localFeature?.current).toBe(true)
    expect(localFeature?.upstream).toBe('origin/feature-remote')

    // Second call should just checkout the existing local branch
    await git(clone, 'checkout', 'main')
    await checkoutRemoteBranch(clone, 'origin/feature-remote')
    const after = await getBranches(clone)
    expect(after.find((b) => b.name === 'feature-remote')?.current).toBe(true)
  }, 60000)

  it('reports branch tips and a branch that is ahead of and behind its upstream at once', async () => {
    const dir = await initRepo()
    await git(dir, 'checkout', '-q', '-b', 'theirs')
    await git(dir, 'commit', '-q', '--allow-empty', '-m', 'theirs 1')
    await git(dir, 'commit', '-q', '--allow-empty', '-m', 'theirs 2')
    await git(dir, 'checkout', '-q', 'main')
    await git(dir, 'commit', '-q', '--allow-empty', '-m', 'ours')
    // A remote that is never contacted: for-each-ref only needs its fetch refspec.
    await git(dir, 'remote', 'add', 'origin', join(dir, 'nowhere.git'))
    await git(dir, 'update-ref', 'refs/remotes/origin/main', 'theirs')
    await git(dir, 'branch', '-q', '-D', 'theirs')
    await git(dir, 'config', 'branch.main.remote', 'origin')
    await git(dir, 'config', 'branch.main.merge', 'refs/heads/main')

    const main = (await getBranches(dir)).find((b) => b.name === 'main')
    expect(main).toMatchObject({ current: true, upstream: 'origin/main', ahead: 1, behind: 2 })
    expect(main?.sha).toBe((await git(dir, 'rev-parse', 'main')).trim())
    expect(await getRemoteBranches(dir)).toEqual([
      {
        name: 'origin/main',
        remote: 'origin',
        shortName: 'main',
        sha: (await git(dir, 'rev-parse', 'refs/remotes/origin/main')).trim()
      }
    ])
  }, 30000)

  it('lists an unborn current branch without a tip', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'gm-ops-'))
    dirs.push(dir)
    await runGit({ cwd: dir, args: ['init', '-b', 'main'] })
    expect(await getBranches(dir)).toEqual([
      { name: 'main', current: true, upstream: null, ahead: 0, behind: 0, sha: null, worktreePath: null }
    ])
  }, 30000)
})
