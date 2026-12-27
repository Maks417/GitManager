import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { describe, expect, it } from 'vitest'
import {
  checkoutRef,
  createBranch,
  deleteBranch,
  getFileDiff,
  getWorkingTreeDiff,
  loadHistory,
  mergeRef,
  planDiscard,
  rebaseOnto,
  saveMergeResult,
  stashApply
} from '../src/git-worker/operations'
import {
  PathsArraySchema,
  RefSchema,
  RepoRelativePathSchema,
  StashRefSchema
} from '../src/main/ipc/parse'
import { resolveRepoPath, resolveRepoPathForWrite } from '../src/git-worker/ops/guards'
import { git, initRepo, trackTempDirs } from './helpers/git-fixture'

const tempDir = trackTempDirs()

/** Every spelling that opens a `.git` folder on some system. */
const GIT_DIR_PATHS = [
  '.git', '.git/config', '.GIT/hooks/pre-commit', 'sub/.git', 'sub\\.git\\config', '.git ', '.git.', '.git. ./config',
  'git~1', 'GIT~1/config', '.git::$INDEX_ALLOCATION/config', '.g\u200cit/config'
]
const LOOKALIKES = ['.gitignore', '.github/workflows/ci.yml', 'src/git/x.ts', 'my.git/x', 'git~2', '.git-blame-ignore-revs']

describe('git op argument guards', () => {
  it('rejects option-like values before they reach git', async () => {
    const dir = await initRepo(tempDir('gm-guard-'))
    const marker = join(dir, 'pwned.txt')

    await expect(rebaseOnto(dir, `--exec=git commit --allow-empty -m pwned`)).rejects.toThrow(
      /Invalid reference/
    )
    await expect(mergeRef(dir, '--help')).rejects.toThrow(/Invalid reference/)
    await expect(createBranch(dir, '-D', false)).rejects.toThrow(/Invalid branch name/)
    await expect(deleteBranch(dir, '--force', false)).rejects.toThrow(/Invalid branch name/)
    await expect(
      loadHistory({ repoPath: dir, branch: `--output=${marker}`, limit: 5 })
    ).rejects.toThrow(/Invalid branch/)
    await expect(getFileDiff(dir, `--output=${marker}`, 'README.md')).rejects.toThrow(/Invalid commit id/)
    await expect(stashApply(dir, '--index', 'a'.repeat(40))).rejects.toThrow(/Invalid stash reference/)
    await expect(stashApply(dir, 'stash@{0}', '--index')).rejects.toThrow(/Invalid commit id/)

    expect(existsSync(marker)).toBe(false)
    expect((await git(dir, 'rev-list', '--count', 'HEAD')).trim()).toBe('1')
  }, 30000)

  it('checks out only real refs and never restores same-named paths', async () => {
    const dir = await initRepo(tempDir('gm-guard-'))
    mkdirSync(join(dir, 'docs'))
    writeFileSync(join(dir, 'docs', 'guide.md'), 'v1\n')
    await git(dir, 'add', '-A')
    await git(dir, 'commit', '-m', 'docs')
    writeFileSync(join(dir, 'docs', 'guide.md'), 'uncommitted edit\n')

    await expect(checkoutRef(dir, 'docs')).rejects.toThrow(/invalid reference/i)
    expect(readFileSync(join(dir, 'docs', 'guide.md'), 'utf8')).toBe('uncommitted edit\n')
  }, 30000)

  it('keeps work-tree reads and writes inside the repository', async () => {
    const dir = await initRepo(tempDir('gm-guard-'))
    await expect(getWorkingTreeDiff(dir, '../outside.txt', 'unstaged')).rejects.toThrow(
      /outside the repository/
    )
    await expect(getWorkingTreeDiff(dir, join(tmpdir(), 'x.txt'), 'unstaged')).rejects.toThrow(
      /Invalid repository path/
    )
    await expect(getFileDiff(dir, 'a'.repeat(40), '../x')).rejects.toThrow(/outside the repository/)
  }, 30000)

  it.skipIf(process.platform === 'win32')('does not follow symlinks out of the repository', async () => {
    const dir = await initRepo(tempDir('gm-guard-'))
    const outside = tempDir('gm-outside-')
    symlinkSync(outside, join(dir, 'linked-dir'))
    writeFileSync(join(outside, 'target.txt'), 'secret\n')
    symlinkSync(join(outside, 'target.txt'), join(dir, 'linked-file'))

    await expect(saveMergeResult(dir, 'linked-dir/evil.txt', 'x')).rejects.toThrow(/outside the repository/)
    await expect(saveMergeResult(dir, 'linked-file', 'x')).rejects.toThrow(/symbolic link/)
    await expect(getWorkingTreeDiff(dir, 'linked-dir/target.txt', 'unstaged')).rejects.toThrow(
      /outside the repository/
    )
    // Like Git, a symlink's content is its target path, never the file it points to.
    const diff = await getWorkingTreeDiff(dir, 'linked-file', 'unstaged')
    expect(diff.newText).toBe(join(outside, 'target.txt'))
    expect(readFileSync(join(outside, 'target.txt'), 'utf8')).toBe('secret\n')
  }, 30000)
})

describe('the .git folder', () => {
  it('is out of reach in both layers', async () => {
    const dir = await initRepo(tempDir('gm-guard-'))
    for (const path of GIT_DIR_PATHS) {
      expect(RepoRelativePathSchema.safeParse(path).success, path).toBe(false)
      expect(() => resolveRepoPath(dir, path), path).toThrow(/inside the \.git folder/)
      await expect(resolveRepoPathForWrite(dir, path), path).rejects.toThrow(/inside the \.git folder/)
      await expect(planDiscard(dir, ['README.md', path]), path).rejects.toThrow(/inside the \.git folder/)
    }
    for (const path of LOOKALIKES) {
      expect(RepoRelativePathSchema.safeParse(path).success, path).toBe(true)
      expect(resolveRepoPath(dir, path), path).toBe(join(dir, path))
    }
  }, 30000)

  it('is not reached through a link either', async () => {
    const dir = await initRepo(tempDir('gm-guard-'))
    // A junction on Windows, which needs no special rights.
    symlinkSync(join(dir, '.git'), join(dir, 'link'), 'junction')
    await expect(resolveRepoPathForWrite(dir, 'link/config')).rejects.toThrow(/inside the \.git folder/)
    await expect(getWorkingTreeDiff(dir, 'link/config', 'unstaged')).rejects.toThrow(/inside the \.git folder/)
  }, 30000)

  it('and files without a conflict are never written as a merge result', async () => {
    const dir = await initRepo(tempDir('gm-guard-'))
    await expect(saveMergeResult(dir, '.git/hooks/pre-commit', 'x')).rejects.toThrow(/inside the \.git folder/)
    expect(existsSync(join(dir, '.git', 'hooks', 'pre-commit'))).toBe(false)

    await expect(saveMergeResult(dir, 'README.md', 'x')).rejects.toThrow(/No unresolved conflict/)
    await expect(saveMergeResult(dir, 'new/folder/file.txt', 'x')).rejects.toThrow(/No unresolved conflict/)
    expect(readFileSync(join(dir, 'README.md'), 'utf8')).toBe('# repo\n')
    expect(existsSync(join(dir, 'new'))).toBe(false)
  }, 30000)
})

describe('IPC input schemas', () => {
  it('validates refs, stash refs and repository-relative paths', () => {
    expect(RefSchema.safeParse('feature/login').success).toBe(true)
    expect(RefSchema.safeParse('--exec=calc').success).toBe(false)
    expect(RefSchema.safeParse('main\n--x').success).toBe(false)
    expect(StashRefSchema.safeParse('stash@{2}').success).toBe(true)
    expect(StashRefSchema.safeParse('--index').success).toBe(false)
    expect(RepoRelativePathSchema.safeParse('src/app.ts').success).toBe(true)
    expect(RepoRelativePathSchema.safeParse('..hidden/file').success).toBe(true)
    expect(RepoRelativePathSchema.safeParse('../secret').success).toBe(false)
    expect(RepoRelativePathSchema.safeParse('a/../../secret').success).toBe(false)
    expect(RepoRelativePathSchema.safeParse('/etc/passwd').success).toBe(false)
    expect(RepoRelativePathSchema.safeParse('C:\\Windows\\win.ini').success).toBe(false)
    expect(PathsArraySchema.safeParse(['ok.txt', '../nope']).success).toBe(false)
  })
})
