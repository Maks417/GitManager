import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { join } from 'path'
import { describe, expect, it } from 'vitest'
import type { StatusEntry, SubmoduleChange } from '@shared/ipc'
import { runGit } from '../src/git-worker/git-runner'
import {
  commit,
  compareRefs,
  getBranches,
  getCommitDetail,
  getComparisonDiff,
  getFileDiff,
  getMergeSides,
  getRecoveryEntries,
  getStashFileDiff,
  getStashFiles,
  getStatus,
  getWorkingTreeDiff,
  listConflictFiles,
  listStashes,
  planDiscard,
  resetToCommit,
  resolveConflictSide,
  restoreRecovery,
  restoreWorktree,
  saveMergeResult,
  stagePaths,
  stashSave,
  unstagePaths
} from '../src/git-worker/operations'
import { parseRawZ } from '../src/git-worker/ops/history'
import { getDiffHunks } from '../src/git-worker/ops/patch'
import { git, initRepo, repoWithSubmodule, trackTempDirs } from './helpers/git-fixture'

const tempDir = trackTempDirs()
const SUB = 'vendor/lib'
const LIMIT = 60_000

const entryOf = async (dir: string, path = SUB): Promise<StatusEntry | undefined> =>
  (await getStatus(dir)).find((entry) => entry.path === path)
const change = async (dir: string, side: 'staged' | 'unstaged' = 'unstaged'): Promise<SubmoduleChange | undefined> =>
  (await getWorkingTreeDiff(dir, SUB, side)).submodule
const head = async (dir: string): Promise<string> => (await git(dir, 'rev-parse', 'HEAD')).trim()
const none = { newCommits: false, modifiedContent: false, untrackedContent: false }

describe('raw diff records', () => {
  it('give paths, statuses, old names and submodules', () => {
    const ids = `${'1'.repeat(40)} ${'2'.repeat(40)}`
    const out = [
      `:100644 100644 ${ids} M`, 'a b.txt',
      `:100644 100644 ${ids} R087`, 'old.txt', 'new.txt',
      `:160000 160000 ${ids} M`, 'vendor/lib',
      `:100644 160000 ${ids} T`, 'was-a-file',
      `:000000 100755 ${ids} A`, ':odd',
      ''
    ].join('\0')
    expect(parseRawZ(out)).toEqual([
      { path: 'a b.txt', status: 'modified' },
      { path: 'new.txt', oldPath: 'old.txt', status: 'renamed' },
      { path: 'vendor/lib', status: 'modified', submodule: true },
      { path: 'was-a-file', status: 'typechange', submodule: true },
      { path: ':odd', status: 'added' }
    ])
    expect(parseRawZ('')).toEqual([])
  })
})

describe('a changed submodule', () => {
  it('shows the commits it was moved back by, and forward to', async () => {
    const { dir, sub, commits } = await repoWithSubmodule(tempDir)
    await git(sub, 'checkout', '-q', commits[0]!)
    expect(await entryOf(dir)).toMatchObject({ unstaged: true, staged: false, submodule: { ...none, newCommits: true } })
    expect(await getWorkingTreeDiff(dir, SUB, 'unstaged')).toEqual({
      path: SUB,
      oldText: '',
      newText: '',
      binary: false,
      submodule: {
        old: { sha: commits[2], subject: 'lib 3' },
        new: { sha: commits[0], subject: 'lib 1' },
        checkedOut: true,
        counts: { added: 0, removed: 2 },
        added: [],
        removed: [
          { sha: commits[2], subject: 'lib 3' },
          { sha: commits[1], subject: 'lib 2' }
        ],
        modifiedContent: false,
        untrackedContent: false,
        conflicted: false
      }
    })

    await git(dir, 'commit', '-am', 'Go back')
    await git(sub, 'checkout', '-q', commits[1]!)
    expect(await change(dir)).toMatchObject({ counts: { added: 1, removed: 0 }, added: [{ subject: 'lib 2' }], removed: [] })
  }, LIMIT)

  it('tells changed and new files inside it apart from new commits', async () => {
    const { dir, sub, commits } = await repoWithSubmodule(tempDir)
    writeFileSync(join(sub, 'lib.txt'), 'edited\n')
    expect((await entryOf(dir))?.submodule).toEqual({ ...none, modifiedContent: true })
    writeFileSync(join(sub, 'new.txt'), 'new\n')
    expect((await entryOf(dir))?.submodule).toEqual({ newCommits: false, modifiedContent: true, untrackedContent: true })
    const same = { sha: commits[2], subject: 'lib 3' }
    expect(await change(dir)).toMatchObject({ old: same, new: same, counts: null, modifiedContent: true, untrackedContent: true })
  }, LIMIT)

  it('is staged, committed and unstaged like a file, but only as a whole', async () => {
    const { dir, sub, commits } = await repoWithSubmodule(tempDir)
    await git(sub, 'checkout', '-q', commits[1]!)
    expect(await getDiffHunks(dir, SUB, 'unstaged')).toBeUndefined()
    // With this setting `git diff` shows the diff inside the submodule, whose hunks are not this repository's.
    await git(dir, 'config', 'diff.submodule', 'diff')
    expect(await getDiffHunks(dir, SUB, 'unstaged')).toBeUndefined()

    await stagePaths(dir, [SUB])
    expect(await entryOf(dir)).toMatchObject({ staged: true, unstaged: false, submodule: none })
    expect(await change(dir, 'staged')).toMatchObject({ old: { sha: commits[2] }, new: { sha: commits[1] }, counts: { added: 0, removed: 1 } })
    expect(await getDiffHunks(dir, SUB, 'staged')).toBeUndefined()

    await unstagePaths(dir, [SUB])
    expect(await entryOf(dir)).toMatchObject({ staged: false, unstaged: true })
    await stagePaths(dir, [SUB])
    const sha = await commit(dir, 'Use lib 2')
    expect((await git(dir, 'rev-parse', `HEAD:${SUB}`)).trim()).toBe(commits[1])
    expect(await getStatus(dir)).toEqual([])

    expect((await getCommitDetail(dir, sha)).files).toEqual([{ path: SUB, status: 'modified', submodule: true }])
    expect((await getFileDiff(dir, sha, SUB)).submodule).toMatchObject({ counts: { added: 0, removed: 1 }, removed: [{ subject: 'lib 3' }] })
  }, LIMIT)

  it('that is removed, added or not checked out still has its commit', async () => {
    const { dir, sub, commits } = await repoWithSubmodule(tempDir)
    const added = await head(dir)
    expect((await getCommitDetail(dir, added)).files).toEqual([
      { path: '.gitmodules', status: 'added' },
      { path: SUB, status: 'added', submodule: true }
    ])
    expect((await getFileDiff(dir, added, SUB)).submodule).toMatchObject({ old: null, new: { subject: 'lib 3' } })

    rmSync(sub, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
    expect(await entryOf(dir)).toMatchObject({ workTreeStatus: 'D', submodule: none })
    const id = { sha: commits[2], subject: null }
    expect(await change(dir)).toMatchObject({ old: id, new: null, checkedOut: false })
    // An empty folder is how Git leaves a submodule that is not checked out: nothing to report.
    mkdirSync(sub)
    expect(await getStatus(dir)).toEqual([])
    expect((await getFileDiff(dir, added, SUB)).submodule).toMatchObject({ old: null, new: id, checkedOut: false })

    await git(dir, 'rm', '-q', '--cached', SUB)
    expect(await change(dir, 'staged')).toMatchObject({ old: id, new: null })
  }, LIMIT)

  it('shows ids alone for a commit the submodule does not have', async () => {
    const { dir } = await repoWithSubmodule(tempDir)
    const unknown = 'a'.repeat(40)
    await git(dir, 'update-index', '--cacheinfo', `160000,${unknown},${SUB}`)
    await git(dir, 'commit', '-m', 'Name a commit nobody pushed')
    expect((await getFileDiff(dir, await head(dir), SUB)).submodule).toMatchObject({
      old: { subject: 'lib 3' }, new: { sha: unknown, subject: null }, checkedOut: true, counts: null
    })
  }, LIMIT)

  it('is told from files in comparisons and stashes', async () => {
    const { dir, sub, commits } = await repoWithSubmodule(tempDir)
    await git(sub, 'checkout', '-q', commits[1]!)
    writeFileSync(join(dir, 'README.md'), 'more\n')
    await git(dir, 'commit', '-am', 'Both')
    const comparison = await compareRefs(dir, { repoPath: dir, base: 'HEAD~1', target: 'HEAD' })
    expect(comparison.files).toEqual([
      { path: 'README.md', status: 'modified', additions: 1, deletions: 1 },
      { path: SUB, status: 'modified', submodule: true }
    ])
    expect(comparison).toMatchObject({ additions: 1, deletions: 1 })
    const { baseSha, targetSha } = comparison
    expect((await getComparisonDiff(dir, { repoPath: dir, baseSha, targetSha, path: SUB })).submodule).toMatchObject({ new: { subject: 'lib 2' } })

    await git(sub, 'checkout', '-q', commits[0]!)
    await stagePaths(dir, [SUB])
    writeFileSync(join(dir, 'README.md'), 'stashed\n')
    await stashSave(dir)
    const [stash] = await listStashes(dir)
    const request = { ref: stash!.reflogSelector, sha: stash!.sha }
    const { files } = await getStashFiles(dir, request.ref, request.sha)
    expect(files).toContainEqual({ path: SUB, status: 'modified', submodule: true })
    expect((await getStashFileDiff(dir, { repoPath: dir, ...request, path: SUB })).submodule).toMatchObject({ new: { subject: 'lib 1' } })
  }, LIMIT)

  it('is read without running what its settings name', async () => {
    const { dir, sub, commits } = await repoWithSubmodule(tempDir)
    const marker = join(dir, '.git', 'ran.txt').replace(/\\/g, '/')
    const run = `echo ran > "${marker}"; :`
    for (const [key, value] of [
      ['log.showSignature', 'true'], ['gpg.program', run], ['core.pager', run], ['pager.log', run], ['diff.external', run],
      // A partial clone whose missing objects would be fetched with this command.
      ['extensions.partialClone', 'origin'], ['remote.origin.promisor', 'true'], ['remote.origin.url', 'ssh://host.invalid/x'], ['core.sshCommand', run]
    ] as const) await git(sub, 'config', key, value)
    await git(sub, 'checkout', '-q', commits[1]!)
    rmSync(marker, { force: true })
    expect(await change(dir)).toMatchObject({ counts: { added: 0, removed: 1 } })
    await git(dir, 'update-index', '--cacheinfo', `160000,${'b'.repeat(40)},${SUB}`)
    expect(await change(dir)).toMatchObject({ old: { subject: null }, counts: null })
    expect(existsSync(marker)).toBe(false)
  }, LIMIT)

  it('with a damaged .git does not pass for the repository around it', async () => {
    const { dir, sub } = await repoWithSubmodule(tempDir)
    const own = await head(dir)
    await git(dir, 'update-index', '--cacheinfo', `160000,${own},${SUB}`)
    await git(dir, 'commit', '-m', 'Name a commit of the outer repository')
    rmSync(join(sub, '.git'))
    mkdirSync(join(sub, '.git'))
    expect((await getFileDiff(dir, await head(dir), SUB)).submodule).toMatchObject({ new: { sha: own, subject: null }, counts: null })
  }, LIMIT)
})

describe('discarding', () => {
  it('refuses a selection with a submodule before touching anything', async () => {
    const { dir, sub } = await repoWithSubmodule(tempDir)
    writeFileSync(join(sub, 'lib.txt'), 'edited\n')
    writeFileSync(join(dir, 'README.md'), 'edited\n')
    await expect(planDiscard(dir, ['README.md', SUB])).rejects.toThrow(/Nothing was discarded\. vendor\/lib: discard/)
    expect(await planDiscard(dir, ['README.md'])).toEqual({ restore: ['README.md'], inTheWay: [], remove: [], conflicted: [] })
  }, LIMIT)

  it('saves a backup that holds the submodule commit, and one can be restored beside a dirty submodule', async () => {
    const { dir, sub, commits } = await repoWithSubmodule(tempDir)
    await git(sub, 'checkout', '-q', commits[1]!)
    writeFileSync(join(sub, 'lib.txt'), 'edited\n')
    writeFileSync(join(dir, 'README.md'), 'edited\n')
    // Below the check in planDiscard: the backup itself must cope with a submodule.
    await restoreWorktree(dir, ['README.md', SUB])
    const [backup] = (await getRecoveryEntries(dir)).saved
    expect((await git(dir, 'rev-parse', `${backup!.id}:${SUB}`)).trim()).toBe(commits[1])
    expect(readFileSync(join(sub, 'lib.txt'), 'utf8')).toBe('edited\n')

    await stagePaths(dir, [SUB])
    await commit(dir, 'Use lib 2')
    writeFileSync(join(dir, 'README.md'), 'again\n')
    await restoreWorktree(dir, ['README.md'])
    const [second] = (await getRecoveryEntries(dir)).saved
    expect((await entryOf(dir))?.submodule).toEqual({ ...none, modifiedContent: true })
    await restoreRecovery(dir, second!.id)
    expect(readFileSync(join(dir, 'README.md'), 'utf8')).toBe('again\n')
  }, LIMIT)

  it('of everything, by a hard reset, works with a changed submodule', async () => {
    const { dir, sub, commits } = await repoWithSubmodule(tempDir)
    await git(sub, 'checkout', '-q', commits[1]!)
    writeFileSync(join(dir, 'README.md'), 'edited\n')
    await resetToCommit(dir, await head(dir), 'hard')
    expect(readFileSync(join(dir, 'README.md'), 'utf8')).toBe('# repo\n')
    expect(await head(sub)).toBe(commits[1])
  }, LIMIT)
})

describe('a repository that is not a submodule', () => {
  it('is named as such and never staged, alone or in a new folder', async () => {
    const dir = await initRepo(tempDir('gm-nested-'))
    mkdirSync(join(dir, 'tools', 'inner'), { recursive: true })
    await initRepo(join(dir, 'tools', 'inner'))
    writeFileSync(join(dir, 'tools', 'run.sh'), 'run\n')
    const nested = await entryOf(dir, 'tools/inner/')
    expect(nested).toMatchObject({ untracked: true, nestedRepo: true })
    expect(nested).not.toHaveProperty('submodule')
    expect(await getWorkingTreeDiff(dir, 'tools/inner/', 'unstaged')).toMatchObject({ nestedRepo: true, oldText: '', newText: '' })

    const refusal = /tools\/inner is a Git repository of its own, not a submodule/
    for (const path of ['tools/inner/', 'tools/inner', 'tools/']) await expect(stagePaths(dir, [path]), path).rejects.toThrow(refusal)
    expect(await git(dir, 'diff', '--cached', '--name-only')).toBe('')
    await stagePaths(dir, ['tools/run.sh'])
    expect(await git(dir, 'diff', '--cached', '--name-only')).toBe('tools/run.sh\n')

    // Too many new files: folders are one entry each, and the repository among them is still told.
    writeFileSync(join(dir, 'other.txt'), 'x\n')
    await initRepo((mkdirSync(join(dir, 'top')), join(dir, 'top')))
    const listed = await getStatus(dir, { untrackedLimit: 1 })
    expect(listed.find((entry) => entry.path === 'top/')).toMatchObject({ nestedRepo: true })
  }, LIMIT)

  it('is kept when it took the place of a file', async () => {
    const dir = await initRepo(tempDir('gm-replaced-'))
    rmSync(join(dir, 'README.md'))
    mkdirSync(join(dir, 'README.md'))
    await initRepo(join(dir, 'README.md'))
    const entry = await entryOf(dir, 'README.md')
    expect(entry).toMatchObject({ workTreeStatus: 'T', nestedRepo: true })
    expect(entry).not.toHaveProperty('submodule')
    await expect(stagePaths(dir, ['README.md'])).rejects.toThrow(/not a submodule/)
    await expect(planDiscard(dir, ['README.md'])).rejects.toThrow(/Nothing was discarded/)
    expect(existsSync(join(dir, 'README.md', '.git'))).toBe(true)
  }, LIMIT)

  it('is a submodule once .gitmodules names it, so an unstaged new one can be staged again', async () => {
    const { dir, commits } = await repoWithSubmodule(tempDir)
    await git(dir, 'rm', '-q', '--cached', SUB)
    await git(dir, 'commit', '-m', 'Forget it')
    expect(await entryOf(dir, `${SUB}/`)).toMatchObject({ untracked: true, submodule: { newCommits: true } })
    expect((await getWorkingTreeDiff(dir, `${SUB}/`, 'unstaged')).submodule).toMatchObject({ old: null, new: { sha: commits[2] } })
    await stagePaths(dir, [`${SUB}/`])
    expect(await entryOf(dir)).toMatchObject({ staged: true, indexStatus: 'A' })
  }, LIMIT)
})

describe('a submodule both sides of a merge changed', () => {
  async function conflicted(): Promise<{ dir: string; sub: string; ours: string; theirs: string }> {
    const { dir, sub, commits } = await repoWithSubmodule(tempDir)
    const side = async (branch: string): Promise<string> => {
      await git(sub, 'checkout', '-q', '-b', branch, commits[1]!)
      await git(sub, 'commit', '-q', '--allow-empty', '-m', branch)
      await git(dir, 'commit', '-qam', branch)
      return head(sub)
    }
    await git(dir, 'checkout', '-q', '-b', 'other')
    const theirs = await side('theirs')
    await git(dir, 'checkout', '-q', 'main')
    const ours = await side('ours')
    expect((await runGit({ cwd: dir, args: ['merge', 'other'] })).code).not.toBe(0)
    return { dir, sub, ours, theirs }
  }

  it('is taken from one side whole, whatever is checked out', async () => {
    const { dir, sub, ours, theirs } = await conflicted()
    expect(await entryOf(dir)).toMatchObject({ conflicted: true, submodule: {} })
    expect(await change(dir)).toMatchObject({ conflicted: true, old: { sha: ours }, new: { sha: theirs } })
    expect(await listConflictFiles(dir)).toMatchObject([{ path: SUB, submodule: true, hasOurs: true, hasTheirs: true }])
    expect((await getMergeSides(dir, SUB)).submodule).toEqual({ ours: { sha: ours, subject: 'ours' }, theirs: { sha: theirs, subject: 'theirs' } })
    await expect(saveMergeResult(dir, SUB, 'text')).rejects.toThrow()

    await resolveConflictSide(dir, SUB, 'theirs')
    expect(await listConflictFiles(dir)).toEqual([])
    expect((await git(dir, 'rev-parse', `:${SUB}`)).trim()).toBe(theirs)
    expect(await head(sub)).toBe(ours)
    expect((await getBranches(dir)).find((b) => b.current)?.name).toBe('main')
  }, LIMIT)
})
