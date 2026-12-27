import { randomUUID } from 'crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import type { RecoveryEntry } from '@shared/ipc'
import { describe, expect, it } from 'vitest'
import { commit, deleteBranch, getRecoveryEntries, getWatchFingerprint, listStashes, loadHistory, resetToCommit, restoreRecovery, restoreWorktree, deleteRecovery, stashApply, stashDrop, stashPop, stashSave } from '../src/git-worker/operations'
import { readRefs } from '../src/git-worker/ops/branches'
import { expiredRecoveryRefs, pruneRecovery, saveWorktreeRecovery } from '../src/git-worker/ops/recovery'
import { runGit } from '../src/git-worker/git-runner'
import { RECOVERY_KEEP_COUNT, RECOVERY_KEEP_DAYS } from '../src/shared/recovery-limits'
import { git, initRepo, mergeWithConflicts, trackTempDirs } from './helpers/git-fixture'

const temp = trackTempDirs()
const DAY = 24 * 60 * 60 * 1000

async function savedEntries(repo: string): Promise<RecoveryEntry[]> {
  return (await getRecoveryEntries(repo)).saved
}

function refName(at: number, kind = 'commit'): string {
  return `refs/git-manager/recovery/${at}-${kind}-${randomUUID()}`
}

describe('saved recovery backups', () => {
  it('hides saved recovery refs from branch decorations even when their commit is still reachable', async () => {
    const repo = await initRepo(temp('gm-recovery-decoration-'))
    const head = (await git(repo, 'rev-parse', 'HEAD')).trim()
    await resetToCommit(repo, head, 'soft')
    expect((await savedEntries(repo)).some((entry) => entry.saved && entry.sha === head)).toBe(true)
    const history = await loadHistory({ repoPath: repo, limit: 200 })
    expect(history.commits).toHaveLength(1)
    expect(history.commits[0]!.refs.every((ref) => !ref.name.startsWith('refs/git-manager/'))).toBe(true)
  })

  it('restores the exact index and tracked edits after hard reset without touching the stash list', async () => {
    const repo = await initRepo(temp('gm-recovery-reset-'))
    const base = (await git(repo, 'rev-parse', 'HEAD')).trim()
    writeFileSync(join(repo, 'README.md'), 'next commit\n')
    await git(repo, 'commit', '-am', 'next')
    const head = (await git(repo, 'rev-parse', 'HEAD')).trim()
    writeFileSync(join(repo, 'README.md'), 'staged\n')
    await git(repo, 'add', 'README.md')
    writeFileSync(join(repo, 'README.md'), 'unstaged\n')
    const index = await git(repo, 'diff', '--cached')
    const worktree = await git(repo, 'diff')
    await resetToCommit(repo, base, 'hard')
    const entries = await savedEntries(repo)
    expect(entries.some((entry) => entry.saved && entry.kind === 'commit' && entry.sha === head)).toBe(true)
    const backup = entries.find((entry) => entry.kind === 'worktree')!
    expect(backup).toBeDefined()
    expect((await git(repo, 'stash', 'list')).trim()).toBe('')
    // Restore on its original commit, just as a user can recover that commit to a branch.
    await git(repo, 'checkout', '-b', 'recovered', head)
    await restoreRecovery(repo, backup.id)
    expect(await git(repo, 'diff', '--cached')).toBe(index)
    expect(await git(repo, 'diff')).toBe(worktree)
    expect(readFileSync(join(repo, 'README.md'), 'utf8')).toBe('unstaged\n')
    await expect(restoreRecovery(repo, backup.id)).rejects.toThrow(/Commit or stash/)
    await deleteRecovery(repo, backup.id)
    expect((await savedEntries(repo)).some((entry) => entry.id === backup.id)).toBe(false)
    await expect(deleteRecovery(repo, 'refs/heads/main')).rejects.toThrow(/not a Git Manager/)
  }, 30000)

  it('backs up discarded tracked files and keeps snapshots out of normal history', async () => {
    const repo = await initRepo(temp('gm-recovery-discard-'))
    writeFileSync(join(repo, 'README.md'), 'keep my edits\n')
    await restoreWorktree(repo, ['README.md'])
    expect(readFileSync(join(repo, 'README.md'), 'utf8')).toBe('# repo\n')
    const backup = (await savedEntries(repo)).find((entry) => entry.kind === 'worktree')!
    expect(backup).toBeDefined()
    const history = await loadHistory({ repoPath: repo, limit: 200 })
    expect(history.commits).toHaveLength(1)
    await restoreRecovery(repo, backup.id)
    expect(readFileSync(join(repo, 'README.md'), 'utf8')).toBe('keep my edits\n')
  })

  it('preserves amended commits and deleted branches even when no normal ref reaches them', async () => {
    const repo = await initRepo(temp('gm-recovery-commits-'))
    const oldHead = (await git(repo, 'rev-parse', 'HEAD')).trim()
    await commit(repo, 'replacement', true)
    expect((await savedEntries(repo)).some((entry) => entry.saved && entry.sha === oldHead)).toBe(true)
    await git(repo, 'checkout', '-b', 'temporary')
    writeFileSync(join(repo, 'branch.txt'), 'branch\n')
    await git(repo, 'add', '.')
    await git(repo, 'commit', '-m', 'branch commit')
    const tip = (await git(repo, 'rev-parse', 'HEAD')).trim()
    await git(repo, 'checkout', 'main')
    await deleteBranch(repo, 'temporary', true)
    expect((await savedEntries(repo)).some((entry) => entry.saved && entry.sha === tip && /temporary/.test(entry.label))).toBe(true)
    const history = await loadHistory({ repoPath: repo, limit: 200 })
    expect(history.commits.some((entry) => entry.sha === tip || entry.sha === oldHead)).toBe(false)
    const inspected = await loadHistory({ repoPath: repo, search: tip, limit: 200 })
    expect(inspected.commits.map((entry) => entry.sha)).toEqual([tip])
  }, 30000)

  it('preserves tracked content and ordinary staged changes of the whole tree during a conflict', async () => {
    const repo = await initRepo(temp('gm-recovery-conflict-'), { initialCommit: false })
    await mergeWithConflicts(repo, {
      base: { 'clash.txt': 'base\n', 'tracked.txt': 'original\n', 'staged.txt': 'original\n' },
      theirs: { 'clash.txt': 'theirs\n' },
      ours: { 'clash.txt': 'ours\n' }
    })
    writeFileSync(join(repo, 'staged.txt'), 'staged change\n')
    await git(repo, 'add', 'staged.txt')
    writeFileSync(join(repo, 'tracked.txt'), 'discarded change\n')
    const markers = readFileSync(join(repo, 'clash.txt'), 'utf8')
    const stages = await git(repo, 'ls-files', '--stage', '-z')
    await saveWorktreeRecovery(repo, 'Before hard reset: tracked changes')
    expect(await git(repo, 'ls-files', '--stage', '-z')).toBe(stages)
    expect(readFileSync(join(repo, 'clash.txt'), 'utf8')).toBe(markers)
    const backup = (await savedEntries(repo)).find((entry) => entry.kind === 'worktree')!
    expect(backup.label).toMatch(/unresolved index stages excluded/)
    await expect(restoreRecovery(repo, backup.id)).rejects.toThrow(/Finish or abort/)
    await git(repo, 'reset', '--hard', 'HEAD')
    await restoreRecovery(repo, backup.id)
    expect(readFileSync(join(repo, 'clash.txt'), 'utf8')).toBe(markers)
    expect(readFileSync(join(repo, 'tracked.txt'), 'utf8')).toBe('discarded change\n')
    expect((await git(repo, 'diff', '--cached', '--name-only')).trim()).toBe('staged.txt')
    expect((await git(repo, 'ls-files', '-u')).trim()).toBe('')
    expect((await git(repo, 'stash', 'list')).trim()).toBe('')
  }, 30000)

  it('blocks tracked-file discard before the first commit when a backup cannot be saved', async () => {
    const repo = await initRepo(temp('gm-recovery-unborn-'), { initialCommit: false })
    writeFileSync(join(repo, 'new.txt'), 'staged\n')
    await git(repo, 'add', 'new.txt')
    writeFileSync(join(repo, 'new.txt'), 'unsaved\n')
    await expect(restoreWorktree(repo, ['new.txt'])).rejects.toThrow(/Create the first commit/)
    expect(readFileSync(join(repo, 'new.txt'), 'utf8')).toBe('unsaved\n')
  })
})

describe('dropped stashes', () => {
  it('refuses to apply, pop or drop when the position now names another stash', async () => {
    const repo = await initRepo(temp('gm-stash-stale-'))
    writeFileSync(join(repo, 'README.md'), 'first\n')
    await stashSave(repo, 'first')
    const [first] = await listStashes(repo)
    expect(first!.sha).toBe((await git(repo, 'rev-parse', 'stash@{0}')).trim())
    // Another tool stashes after the list was shown.
    writeFileSync(join(repo, 'README.md'), 'second\n')
    await git(repo, 'stash', 'push', '-m', 'second')

    for (const action of [stashApply, stashPop, stashDrop]) {
      await expect(action(repo, first!.reflogSelector, first!.sha)).rejects.toThrow(/stash list has changed/)
    }
    // A position past the end of the list, as after a drop elsewhere.
    await expect(stashDrop(repo, 'stash@{5}', first!.sha)).rejects.toThrow(/stash list has changed/)
    expect((await listStashes(repo)).map((s) => s.message)).toEqual(['On main: second', 'On main: first'])
    expect((await git(repo, 'status', '--porcelain')).trim()).toBe('')
    expect(await savedEntries(repo)).toEqual([])
  }, 30000)

  it('keeps a dropped stash, with its staged and untracked files, restorable', async () => {
    const repo = await initRepo(temp('gm-stash-drop-'))
    writeFileSync(join(repo, 'staged.txt'), 'staged\n')
    await git(repo, 'add', 'staged.txt')
    writeFileSync(join(repo, 'README.md'), 'tracked edit\n')
    writeFileSync(join(repo, 'notes.txt'), 'untracked\n')
    await stashSave(repo, 'my work')
    const [stash] = await listStashes(repo)
    await stashDrop(repo, stash!.reflogSelector, stash!.sha)
    expect(await listStashes(repo)).toEqual([])

    const backup = (await savedEntries(repo)).find((entry) => entry.kind === 'stash')!
    expect(backup.sha).toBe(stash!.sha)
    expect(backup.label).toMatch(/^Dropped stash: On main: my work \(stashed \d{4}-\d\d-\d\d \d\d:\d\d\)$/)
    expect(existsSync(join(repo, 'notes.txt'))).toBe(false)
    await restoreRecovery(repo, backup.id)
    expect(readFileSync(join(repo, 'README.md'), 'utf8')).toBe('tracked edit\n')
    expect(readFileSync(join(repo, 'notes.txt'), 'utf8')).toBe('untracked\n')
    expect((await git(repo, 'diff', '--cached', '--name-only')).trim()).toBe('staged.txt')
    expect((await git(repo, 'ls-files', '--others')).trim()).toBe('notes.txt')
  }, 30000)

  it('restores a dropped stash whose staged part no longer fits the branch', async () => {
    const repo = await initRepo(temp('gm-stash-moved-'))
    writeFileSync(join(repo, 'README.md'), 'new title\n')
    await git(repo, 'add', 'README.md')
    writeFileSync(join(repo, 'notes.txt'), 'untracked\n')
    await stashSave(repo, 'my work')
    const [stash] = await listStashes(repo)
    await stashDrop(repo, stash!.reflogSelector, stash!.sha)
    // The same change was committed since, so the staged patch cannot be applied again.
    writeFileSync(join(repo, 'README.md'), 'new title\n')
    await git(repo, 'commit', '-am', 'new title')

    const backup = (await savedEntries(repo)).find((entry) => entry.kind === 'stash')!
    await restoreRecovery(repo, backup.id)
    expect(readFileSync(join(repo, 'README.md'), 'utf8')).toBe('new title\n')
    expect(readFileSync(join(repo, 'notes.txt'), 'utf8')).toBe('untracked\n')
  }, 30000)
})

describe('backups before a discard', () => {
  /** The trees of a stash-shaped commit: work tree, then index. */
  const trees = async (repo: string, sha: string): Promise<string> =>
    git(repo, 'rev-parse', `${sha}^{tree}`, `${sha}^2^{tree}`, `${sha}^1`, `${sha}^2^1`)

  const leftovers = (): string[] => readdirSync(tmpdir()).filter((name) => name.startsWith('git-manager-recovery-'))

  it('hold what `git stash create` would for the same files, and restore it', async () => {
    const repo = await initRepo(temp('gm-recovery-paths-'))
    await git(repo, 'config', 'core.autocrlf', 'false')
    await git(repo, 'config', 'core.fileMode', 'false')
    mkdirSync(join(repo, 'dir'))
    const body = 'one\ntwo\nthree\nfour\nfive\n'
    for (const name of ['both.txt', 'gone.txt', 'dropped.txt', 'old.txt', 'run.sh', 'dir/[a].txt', 'dir/ünï.txt']) {
      writeFileSync(join(repo, name), `${name}\n${body}`)
    }
    await git(repo, 'add', '-A')
    await git(repo, 'commit', '-qm', 'files')

    writeFileSync(join(repo, 'both.txt'), 'staged\n')
    await git(repo, 'add', 'both.txt')
    writeFileSync(join(repo, 'both.txt'), 'unstaged\n')
    rmSync(join(repo, 'gone.txt'))
    await git(repo, 'rm', '-q', 'dropped.txt')
    await git(repo, 'mv', 'old.txt', 'new.txt')
    writeFileSync(join(repo, 'new.txt'), `new.txt\n${body}edited\n`)
    await git(repo, 'update-index', '--chmod=+x', 'run.sh')
    writeFileSync(join(repo, 'run.sh'), 'echo\n')
    writeFileSync(join(repo, 'dir', '[a].txt'), 'brackets\n')
    writeFileSync(join(repo, 'dir', 'ünï.txt'), 'unicode\n')
    writeFileSync(join(repo, 'added.txt'), 'added\n')
    await git(repo, 'add', 'added.txt')
    writeFileSync(join(repo, 'added.txt'), 'added, then edited\n')
    // `new.txt` alone: the file it was renamed from comes along.
    const paths = ['both.txt', 'gone.txt', 'dropped.txt', 'new.txt', 'run.sh', 'dir/', 'added.txt']
    const stashed = (await git(repo, 'stash', 'create', 'reference')).trim()
    const cached = await git(repo, 'diff', '--cached', '-M', '--raw', '--abbrev=40')
    const index = await git(repo, 'ls-files', '--stage')
    await saveWorktreeRecovery(repo, 'Before discarding', paths)
    expect(await git(repo, 'ls-files', '--stage')).toBe(index)
    const [backup] = await savedEntries(repo)
    expect(backup).toMatchObject({ kind: 'worktree', label: 'Before discarding' })
    expect(await trees(repo, backup!.sha)).toBe(await trees(repo, stashed))

    await git(repo, 'reset', '-q', '--hard')
    await git(repo, 'clean', '-fdq')
    await restoreRecovery(repo, backup!.id)
    expect(readFileSync(join(repo, 'both.txt'), 'utf8')).toBe('unstaged\n')
    expect(await git(repo, 'show', ':both.txt')).toBe('staged\n')
    expect(existsSync(join(repo, 'gone.txt'))).toBe(false)
    expect(existsSync(join(repo, 'old.txt'))).toBe(false)
    expect(readFileSync(join(repo, 'dir', 'ünï.txt'), 'utf8')).toBe('unicode\n')
    expect(await git(repo, 'diff', '--cached', '-M', '--raw', '--abbrev=40')).toBe(cached)
    expect((await git(repo, 'stash', 'list')).trim()).toBe('')
  }, 30000)

  it('leave out every other change, without even reading it', async () => {
    const repo = await initRepo(temp('gm-recovery-only-'))
    writeFileSync(join(repo, 'large.bin'), 'v1')
    writeFileSync(join(repo, 'staged.txt'), 'v1')
    await git(repo, 'add', '-A')
    await git(repo, 'commit', '-qm', 'files')
    writeFileSync(join(repo, 'README.md'), 'discard me\n')
    writeFileSync(join(repo, 'large.bin'), 'a large file with other work')
    writeFileSync(join(repo, 'staged.txt'), 'v2')
    await git(repo, 'add', 'staged.txt')
    const before = leftovers()

    await restoreWorktree(repo, ['README.md'])
    const [backup] = await savedEntries(repo)
    expect((await git(repo, 'diff', '--name-only', 'HEAD', backup!.sha)).trim()).toBe('README.md')
    expect((await git(repo, 'diff', '--name-only', 'HEAD', `${backup!.sha}^2`)).trim()).toBe('')
    const blob = (await git(repo, 'hash-object', 'large.bin')).trim()
    expect((await runGit({ cwd: repo, args: ['cat-file', '-e', blob] })).code).not.toBe(0)
    expect(leftovers().filter((name) => !before.includes(name))).toEqual([])
  }, 30000)

  it('hold a file added with `git add -N`, which `git stash create` refuses', async () => {
    const repo = await initRepo(temp('gm-recovery-intent-'))
    writeFileSync(join(repo, 'intent.txt'), 'intent to add\n')
    await git(repo, 'add', '-N', 'intent.txt')
    await saveWorktreeRecovery(repo, 'Before discarding', ['intent.txt'])
    const [backup] = await savedEntries(repo)
    await git(repo, 'rm', '-qf', '--cached', 'intent.txt')
    rmSync(join(repo, 'intent.txt'))
    await restoreRecovery(repo, backup!.id)
    expect(readFileSync(join(repo, 'intent.txt'), 'utf8').trim()).toBe('intent to add')
  }, 30000)

  it('record a file replaced by a folder as deleted, where `git stash create` keeps the old file', async () => {
    const repo = await initRepo(temp('gm-recovery-swap-'))
    rmSync(join(repo, 'README.md'))
    mkdirSync(join(repo, 'README.md'))
    writeFileSync(join(repo, 'README.md', 'inner.txt'), 'untracked\n')
    await saveWorktreeRecovery(repo, 'Before discarding', ['README.md'])
    const [backup] = await savedEntries(repo)
    expect((await git(repo, 'diff', '--name-status', 'HEAD', backup!.sha)).trim()).toBe('D\tREADME.md')
  }, 30000)

  it('work during a merge, and need nothing saved for a file that did not change', async () => {
    const repo = await initRepo(temp('gm-recovery-merge-'), { initialCommit: false })
    await mergeWithConflicts(repo, {
      base: { 'clash.txt': 'base\n', 'tracked.txt': 'original\n' },
      theirs: { 'clash.txt': 'theirs\n' },
      ours: { 'clash.txt': 'ours\n' }
    })
    await restoreWorktree(repo, ['tracked.txt'])
    expect(await savedEntries(repo)).toEqual([])

    writeFileSync(join(repo, 'tracked.txt'), 'discarded change\n')
    const stages = await git(repo, 'ls-files', '--stage')
    await restoreWorktree(repo, ['tracked.txt'])
    expect(await git(repo, 'ls-files', '--stage')).toBe(stages)
    const [backup] = await savedEntries(repo)
    expect(backup!.label).toBe('Before discarding tracked files')
    await git(repo, 'reset', '-q', '--hard')
    await restoreRecovery(repo, backup!.id)
    expect((await git(repo, 'status', '--porcelain')).trim()).toBe('M tracked.txt')

    // A conflicted path cannot be saved on its own: the whole tree is, as for a hard reset.
    await git(repo, 'reset', '-q', '--hard')
    await runGit({ cwd: repo, args: ['merge', 'theirs'] })
    await saveWorktreeRecovery(repo, 'Conflicted', ['clash.txt'])
    expect((await savedEntries(repo))[0]!.label).toBe('Conflicted (unresolved index stages excluded)')
  }, 30000)
})

describe('retention', () => {
  it('drops backups that are too old or too many, and nothing the app did not name', () => {
    const now = Date.UTC(2026, 0, 1)
    const recent = Array.from({ length: RECOVERY_KEEP_COUNT + 2 }, (_, i) => refName(now - i * 1000))
    const old = refName(now - RECOVERY_KEEP_DAYS * DAY - 1, 'worktree')
    const oldStash = refName(now - RECOVERY_KEEP_DAYS * DAY - 2, 'stash')
    const edge = refName(now - RECOVERY_KEEP_DAYS * DAY)
    expect(expiredRecoveryRefs([edge, oldStash, old, recent[0]!], now)).toEqual([old, oldStash])
    expect(expiredRecoveryRefs([...recent].reverse(), now)).toEqual(recent.slice(RECOVERY_KEEP_COUNT))
    expect(expiredRecoveryRefs(['refs/git-manager/recovery/notes', 'refs/heads/main', ''], now)).toEqual([])
  })

  it('runs when a backup is saved', async () => {
    const repo = await initRepo(temp('gm-recovery-prune-'))
    const head = (await git(repo, 'rev-parse', 'HEAD')).trim()
    const old = refName(Date.now() - (RECOVERY_KEEP_DAYS + 1) * DAY)
    const kept = refName(Date.now() - (RECOVERY_KEEP_DAYS - 1) * DAY)
    for (const ref of [old, kept]) await git(repo, 'update-ref', '--create-reflog', '-m', 'earlier', ref, head)
    await resetToCommit(repo, head, 'soft')
    expect((await savedEntries(repo)).map((entry) => entry.label)).toEqual(['Before soft reset', 'earlier'])
    await pruneRecovery(repo, Date.now() + 2 * DAY)
    expect((await savedEntries(repo)).map((entry) => entry.label)).toEqual(['Before soft reset'])
  }, 30000)
})

describe('listing backups', () => {
  it('pages through all of them, with labels where Git still has them', async () => {
    const repo = await initRepo(temp('gm-recovery-pages-'))
    const head = (await git(repo, 'rev-parse', 'HEAD')).trim()
    const now = Date.now()
    for (let i = 0; i < 5; i++) {
      // The third has no reflog, as after `git reflog expire`.
      await git(repo, 'update-ref', ...(i === 2 ? [] : ['--create-reflog']), '-m', `backup ${i}`, refName(now - i * 1000, i === 1 ? 'stash' : 'commit'), head)
    }
    const first = await getRecoveryEntries(repo, { limit: 2 })
    expect(first.saved.map((entry) => entry.label)).toEqual(['backup 0', 'backup 1'])
    expect(first.saved.map((entry) => entry.kind)).toEqual(['commit', 'stash'])
    expect(first.recent.length).toBeGreaterThan(0)
    // A backup made meanwhile does not shift the next page.
    await git(repo, 'update-ref', '--create-reflog', '-m', 'newer', refName(now + 1000), head)
    const second = await getRecoveryEntries(repo, { limit: 2, before: first.nextCursor! })
    expect(second.saved.map((entry) => entry.label)).toEqual(['Saved backup', 'backup 3'])
    expect(second.recent).toEqual([])
    const third = await getRecoveryEntries(repo, { limit: 2, before: second.nextCursor! })
    expect(third.saved.map((entry) => entry.label)).toEqual(['backup 4'])
    expect(third.nextCursor).toBeNull()
  }, 30000)

  it('does not count as a change to history', async () => {
    const repo = await initRepo(temp('gm-recovery-quiet-'))
    const before = [(await readRefs(repo)).fingerprint, await getWatchFingerprint(repo)]
    await resetToCommit(repo, (await git(repo, 'rev-parse', 'HEAD')).trim(), 'soft')
    expect(await savedEntries(repo)).toHaveLength(1)
    expect([(await readRefs(repo)).fingerprint, await getWatchFingerprint(repo)]).toEqual(before)
  }, 30000)
})
