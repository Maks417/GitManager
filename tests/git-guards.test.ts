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
import {
  ApplyPartialRequestSchema,
  CompareRequestSchema,
  DiffRequestSchema,
  HistoryQuerySchema,
  RendererErrorReportSchema,
  RepoRefreshRequestSchema,
  SaveRemoteRequestSchema,
  SetGitIdentityRequestSchema,
  StashOptionsSchema,
  TagPushRequestSchema
} from '../src/shared/ipc'
import { HISTORY_PAGE_SIZE } from '../src/shared/layout-defaults'
import { unwrapIpcError } from '../src/renderer/src/logic/ipc-error'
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

  const sha = 'a'.repeat(40)

  it('fill in defaults, trim, and drop keys they do not know', () => {
    expect(HistoryQuerySchema.parse({ repoPath: 'r', later: 1 })).toStrictEqual({ repoPath: 'r', limit: HISTORY_PAGE_SIZE })
    expect(DiffRequestSchema.parse({ repoPath: 'r', sha, path: 'p' })).toStrictEqual({ repoPath: 'r', sha, path: 'p', parentIndex: 0 })
    expect(CompareRequestSchema.parse({ repoPath: 'r', base: ' a ', target: 'b\n' })).toStrictEqual({
      repoPath: 'r', base: 'a', target: 'b', mergeBase: true
    })
    expect(SaveRemoteRequestSchema.parse({ repoPath: 'r', name: ' o ', url: ' u ', pushUrl: '  ', create: true })).toStrictEqual({
      repoPath: 'r', name: 'o', url: 'u', pushUrl: '', create: true
    })
    expect(TagPushRequestSchema.parse({ repoPath: 'r', opId: 'x'.repeat(8), tag: 't' })).toStrictEqual({
      repoPath: 'r', opId: 'x'.repeat(8), tag: 't', remove: false
    })
    expect(RepoRefreshRequestSchema.parse({ repoPath: 'r', scope: 'meta' })).toStrictEqual({
      repoPath: 'r', scope: 'meta', persistRepository: false
    })
    expect(StashOptionsSchema.optional().parse(undefined)).toBeUndefined()
    expect(StashOptionsSchema.optional().parse({})).toStrictEqual({ includeUntracked: true, keepStaged: false })
    expect(RendererErrorReportSchema.parse({ kind: 'react', message: 'm'.repeat(3000) })).toStrictEqual({
      kind: 'react', message: 'm'.repeat(2000)
    })
  })

  it('refuse wrong types, blank names and numbers out of range', () => {
    const query = (extra: object): boolean => HistoryQuerySchema.safeParse({ repoPath: 'r', ...extra }).success
    expect(query({ limit: 500, skip: 1_000_000, branch: 'main', revealSha: sha })).toBe(true)
    for (const extra of [
      { limit: 0 }, { limit: 501 }, { limit: '5' }, { limit: null }, { skip: -1 }, { skip: 0.5 }, { skip: 1_000_001 },
      { skip: NaN }, { branch: '' }, { branch: '--all' }, { revealSha: 'abc' }, { search: null }, { repoPath: undefined }
    ]) expect(query(extra), JSON.stringify(extra)).toBe(false)
    expect(SaveRemoteRequestSchema.safeParse({ repoPath: 'r', name: '  ', url: 'u', create: true }).success).toBe(false)
    for (const junk of [undefined, null, [], 'r', 1]) expect(HistoryQuerySchema.safeParse(junk).success).toBe(false)
  })

  it('take a partial selection as one hunk or as line numbers', () => {
    const request = { repoPath: 'r', path: 'p', side: 'staged', action: 'unstage', fingerprint: 'f' }
    const selected = (selection: unknown): unknown => ApplyPartialRequestSchema.safeParse({ ...request, selection }).data?.selection
    expect(selected({ hunk: 0, later: 1 })).toStrictEqual({ hunk: 0 })
    expect(selected({ oldLines: [1], newLines: [] })).toStrictEqual({ oldLines: [1], newLines: [] })
    // The first form that fits wins.
    expect(selected({ hunk: 2, oldLines: [1], newLines: [] })).toStrictEqual({ hunk: 2 })
    expect(selected({ hunk: 'x', oldLines: [1], newLines: [2] })).toStrictEqual({ oldLines: [1], newLines: [2] })
    for (const wrong of [{}, { hunk: -1 }, { oldLines: [1] }, { oldLines: [0], newLines: [] }, null]) {
      expect(selected(wrong)).toBeUndefined()
    }
  })

  it('accept the same email addresses in a Git identity as before', () => {
    const email = (value: string): string | undefined =>
      SetGitIdentityRequestSchema.safeParse({ repoPath: 'r', name: 'n', email: value }).data?.email
    for (const ok of ['ada@example.com', "o'neil+git@sub.example.co", 'A_b-c.d@x-y.org', '1+me@users.noreply.example.com']) {
      expect(email(` ${ok} `)).toBe(ok)
    }
    for (const bad of ['', 'ada', 'ada@host', '.a@example.com', 'a.@example.com', 'a..b@example.com', 'a b@example.com', 'a@-x.com', 'é@example.com', 'a@example.c']) {
      expect(email(bad), bad).toBeUndefined()
    }
  })

  it('fail with an error that says what is wrong, and shows no pattern, in the window', () => {
    /** What the dialog shows: Electron passes the thrown error on as text. */
    const shown = (parse: () => unknown): string => {
      try {
        parse()
      } catch (err) {
        expect(err).toBeInstanceOf(Error)
        return unwrapIpcError(`Error invoking remote method 'git:x': ${String(err)}`)
      }
      throw new Error('nothing was thrown')
    }
    const identity = shown(() => SetGitIdentityRequestSchema.parse({ repoPath: 'r', name: 'n', email: 'ada@host' }))
    expect(JSON.parse(identity)).toMatchObject([{ message: 'Invalid email', path: ['email'] }])
    expect(identity).not.toContain('A-Z')
    expect(JSON.parse(shown(() => RefSchema.parse('-x')))).toEqual([{ code: 'custom', message: 'Invalid reference', path: [] }])
    expect(JSON.parse(shown(() => PathsArraySchema.parse(['ok', '../no'])))).toEqual([
      { code: 'custom', message: 'Invalid repository path', path: [1] }
    ])
    expect(JSON.parse(shown(() => StashRefSchema.parse('x')))).toMatchObject([{ message: 'Invalid stash reference', path: [] }])
  })
})
