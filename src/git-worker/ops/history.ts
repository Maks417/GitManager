import type {
  Commit,
  CommitDetail,
  CommitRef,
  DiffResult,
  FileChange,
  HistoryPage,
  HistoryQuery,
  ImagePreview,
  ImageSide
} from '@shared/ipc'
import { decorateCommitsWithColors } from '@history-core/layout'
import { matchBranchPatterns, splitBranchTokens, type BranchName } from '@shared/branch-search'
import { HISTORY_PAGE_SIZE } from '@shared/layout-defaults'
import { parseHistorySearch, type HistorySearch } from '@shared/history-query'
import { gitOk, readGitBlobCapped, readGitShowCapped, runGit, runGitDelimited, type CappedGitOutput } from '../git-runner'
import { canReadObjects, readObject, readObjectInfo } from '../object-reader'
import { assertRevision, assertSha, readRepoFile, resolveRepoPath } from './guards'
import { lfsChange } from './lfs'
import { getDiffHunks, getDiffHunksAndBlobs } from './patch'
import { resolveHeadSha, SHA_RE } from './shared'
import { GITLINK_MODE, submoduleChangeInTrees, workTreeSubmodule } from './submodules'

/** List payload omits body (`%b`) — load body only in commit detail. */
const LIST_LOG_FORMAT = ['%H', '%h', '%P', '%s', '%an', '%ae', '%aI', '%D'].join('%x1f') + '%x1e'

const DETAIL_LOG_FORMAT = [
  '%H',
  '%h',
  '%P',
  '%s',
  '%b',
  '%an',
  '%ae',
  '%aI',
  '%D'
].join('%x1f') + '%x1e'

/** A jump to a commit reads at most this many commits looking for it. */
const REVEAL_MAX_COMMITS = 10_000

function shortRefName(ref: string): string {
  return ref.replace(/^refs\/(heads|remotes|tags)\//, '')
}

/** Parse `%D` from `--decorate=full`: full ref names tell local branches, remotes and tags apart. */
function parseRefs(decorate: string): CommitRef[] {
  if (!decorate.trim()) return []
  return decorate
    .split(', ')
    .map((p) => p.trim())
    .filter((name) => name && !name.startsWith('refs/git-manager/recovery/'))
    .map((name): CommitRef => {
      if (name === 'HEAD') return { name, type: 'head' }
      if (name.startsWith('HEAD -> ')) return { name: `HEAD → ${shortRefName(name.slice(8))}`, type: 'head' }
      if (name.startsWith('tag: ')) return { name: shortRefName(name.slice(5)), type: 'tag' }
      if (name.startsWith('refs/remotes/')) return { name: shortRefName(name), type: 'remote' }
      if (name.startsWith('refs/tags/')) return { name: shortRefName(name), type: 'tag' }
      return { name: shortRefName(name), type: 'local' }
    })
}

function parseListCommitRecord(record: string): Commit | null {
  const parts = record.split('\x1f')
  const sha = parts[0]
  if (!sha) return null
  const [shortSha, parents, subject, authorName, authorEmail, authoredAt, decorate] = parts.slice(1)
  return {
    sha,
    shortSha: shortSha || sha.slice(0, 7),
    subject: subject || '(no subject)',
    body: '',
    authorName: authorName || '',
    authorEmail: authorEmail || '',
    authoredAt: authoredAt || '',
    parents: parents ? parents.split(' ').filter(Boolean) : [],
    refs: parseRefs(decorate || '')
  }
}

/** The commit id a list record starts with. */
function recordSha(record: string): string {
  return record.trimStart().split('\x1f', 1)[0]!
}

function appendSearchArgs(args: string[], search: HistorySearch | null, author: string | undefined): void {
  const authorText = author?.trim() || (search?.kind === 'author' ? search.text : '')
  // A commit id that did not resolve (or later pages) is still looked for in messages.
  const messageText = search && search.kind !== 'author' ? search.text : ''
  if (!authorText && !messageText) return
  // Literal, case-insensitive matching: `(`, `|`, `{` and friends are never regex operators.
  if (hasCasedNonAscii(authorText) || hasCasedNonAscii(messageText)) {
    args.push('--extended-regexp', '--regexp-ignore-case')
    if (authorText) args.push(`--author=${caseFoldedPattern(authorText)}`)
    if (messageText) args.push(`--grep=${caseFoldedPattern(messageText)}`)
    return
  }
  args.push('--fixed-strings', '--regexp-ignore-case')
  if (authorText) args.push(`--author=${authorText}`)
  if (messageText) args.push(`--grep=${messageText}`)
}

function hasCasedNonAscii(text: string): boolean {
  for (const ch of text) if (ch > '\x7f' && ch.toLowerCase() !== ch.toUpperCase()) return true
  return false
}

function escapeExtendedRegexp(text: string): string {
  return text.replace(/[\\^$.[|()*+?{]/g, '\\$&')
}

/**
 * `text` as a literal extended regexp whose non-ASCII letters list their cases: "ошибку" → "(о|О)(ш|Ш)…".
 * Git runs with LC_ALL=C (see spawnGit), where --regexp-ignore-case folds ASCII only; alternatives of
 * whole UTF-8 byte sequences match the same way under any locale and regex engine.
 */
function caseFoldedPattern(text: string): string {
  let pattern = ''
  for (const ch of text) {
    const cases = new Set([ch, ch.toLowerCase(), ch.toUpperCase()])
    pattern +=
      ch > '\x7f' && cases.size > 1
        ? `(${[...cases].map(escapeExtendedRegexp).join('|')})`
        : escapeExtendedRegexp(ch)
  }
  return pattern
}

interface BranchRef extends BranchName {
  /** Full ref name, e.g. `refs/remotes/origin/main`. */
  refName: string
}

/** Local and remote-tracking branches. Full ref names keep a local branch called `origin/x` apart from the remote one. */
async function listBranchRefs(repoPath: string): Promise<BranchRef[]> {
  const out = await gitOk(repoPath, ['for-each-ref', '--format=%(refname)', 'refs/heads', 'refs/remotes'])
  const refs: BranchRef[] = []
  for (const line of out.split('\n')) {
    const refName = line.trim()
    if (refName.startsWith('refs/heads/')) {
      refs.push({ refName, name: refName.slice('refs/heads/'.length), remote: null })
    } else if (refName.startsWith('refs/remotes/')) {
      const name = refName.slice('refs/remotes/'.length)
      const slash = name.indexOf('/')
      if (slash > 0) refs.push({ refName, name, remote: name.slice(0, slash) })
    }
  }
  return refs
}

function noBranchMatches(patterns: string[]): string {
  return `No branch matches ${patterns.map((p) => `"${p}"`).join(' or ')}.`
}

export async function loadHistory(query: HistoryQuery): Promise<HistoryPage> {
  const headSha = await resolveHeadSha(query.repoPath)
  const limit = query.limit ?? HISTORY_PAGE_SIZE
  const reveal = query.revealSha?.toLowerCase()
  // A jump reads from the top down to its commit.
  const skip = reveal ? 0 : (query.skip ?? 0)
  const { branchPatterns, rest } = splitBranchTokens(query.search)

  // Unborn branch / empty repo: no commits yet
  if (!headSha && !query.branch && branchPatterns.length === 0) {
    return { commits: [], nextCursor: null, headSha: null }
  }

  if (query.branch) assertRevision(query.branch, 'branch')
  const search = parseHistorySearch(rest)

  // A commit id jumps straight to that commit (first page only).
  if (search?.kind === 'sha' && skip === 0 && !reveal) {
    const resolved = await runGit({
      cwd: query.repoPath,
      args: ['rev-parse', '--verify', '--quiet', `${search.sha}^{commit}`]
    })
    if (resolved.code === 0) {
      const fullSha = resolved.stdout.trim()
      if (SHA_RE.test(fullSha)) {
        const one = await runGitDelimited({
          cwd: query.repoPath,
          args: ['log', '--decorate=full', `--format=${LIST_LOG_FORMAT}`, '-n', '1', fullSha],
          delimiter: '\x1e',
          maxRecords: 2
        })
        if (one.code === 0) {
          const commits: Commit[] = []
          for (const record of one.records) {
            const trimmed = record.trim()
            if (!trimmed) continue
            const commit = parseListCommitRecord(trimmed)
            if (commit) commits.push(commit)
          }
          const decorated = decorateCommitsWithColors(commits)
          return {
            commits: decorated,
            nextCursor: null,
            headSha
          }
        }
      }
    }
  }

  // `branch:` patterns take the place of the current-branch filter and of the all-branches walk.
  let branchRefs: BranchRef[] | null = null
  if (branchPatterns.length > 0) {
    branchRefs = matchBranchPatterns(branchPatterns, await listBranchRefs(query.repoPath))
    if (branchRefs.length === 0) {
      return {
        commits: [],
        nextCursor: null,
        headSha,
        branches: [],
        notice: noBranchMatches(branchPatterns)
      }
    }
  }
  const branches = branchRefs?.map((b) => b.name)

  // --date-order keeps children before parents, which the lane layout relies on. Pages are offsets
  // into that single walk, so commits reachable only from other branches are never skipped.
  const maxCount = reveal ? REVEAL_MAX_COMMITS + limit : limit
  const args = ['log', '--date-order', '--decorate=full', `--format=${LIST_LOG_FORMAT}`, `--max-count=${maxCount}`]
  if (skip > 0) args.push(`--skip=${skip}`)
  if (query.mergesOnly) args.push('--merges')
  appendSearchArgs(args, search, query.author)

  let input: string | undefined
  if (branchRefs) {
    // On stdin: `branch:*` in a large repository can match more refs than a command line holds.
    args.push('--stdin')
    input = `${branchRefs.map((b) => b.refName).join('\n')}\n`
  } else if (query.branch) {
    if (query.branch === 'HEAD' && !headSha) {
      return { commits: [], nextCursor: null, headSha: null }
    }
    args.push(query.branch)
  } else {
    // Stashes and saved recovery snapshots are not branch history.
    args.push('--exclude=refs/stash', '--exclude=refs/git-manager/recovery/*', '--all')
  }
  if (query.path) args.push('--', query.path)

  // A jump stops one page past its commit, or gives up after REVEAL_MAX_COMMITS.
  let revealIndex = -1
  const logResult = await runGitDelimited({
    cwd: query.repoPath,
    args,
    input,
    delimiter: '\x1e',
    maxRecords: reveal ? undefined : limit + 2,
    stopWhen: reveal
      ? (records) => {
          if (revealIndex < 0 && recordSha(records[records.length - 1]!) === reveal) {
            revealIndex = records.length - 1
          }
          return revealIndex >= 0 ? records.length > revealIndex + limit : records.length >= REVEAL_MAX_COMMITS
        }
      : undefined
  })
  if (logResult.code !== 0) {
    if (/does not have any commits yet|bad revision|unknown revision|ambiguous argument/i.test(logResult.stderr)) {
      return { commits: [], nextCursor: null, headSha, branches }
    }
    throw new Error(logResult.stderr || 'git log failed')
  }

  let commits: Commit[] = []
  for (const record of logResult.records) {
    const trimmed = record.trim()
    if (!trimmed) continue
    const commit = parseListCommitRecord(trimmed)
    if (commit) commits.push(commit)
  }

  let pageSize = limit
  let revealed: boolean | undefined
  if (reveal) {
    const index = commits.findIndex((c) => c.sha === reveal)
    revealed = index >= 0
    // Found: every commit down to it and one page more. Not found: an ordinary first page.
    if (revealed) pageSize = index + 1 + limit
    commits = commits.slice(0, pageSize)
  }

  // The renderer lays out the graph: it continues later pages from a checkpoint of the earlier ones.
  const decorated = decorateCommitsWithColors(commits)
  const nextCursor = decorated.length >= pageSize ? decorated[decorated.length - 1]?.sha ?? null : null

  return {
    commits: decorated,
    nextCursor,
    headSha,
    branches,
    revealed
  }
}

async function isCommit(repoPath: string, sha: string): Promise<boolean> {
  const object = await readObjectInfo(repoPath, sha)
  // A tag also counts: Git follows it to its commit.
  if (object?.found && object.type === 'commit') return true
  return (await runGit({ cwd: repoPath, args: ['cat-file', '-e', `${sha}^{commit}`] })).code === 0
}

export async function getCommitDetail(repoPath: string, sha: string): Promise<CommitDetail> {
  if (!sha || sha === 'HEAD') {
    const head = await resolveHeadSha(repoPath)
    if (!head) {
      throw new Error('This repository has no commits yet. Commit your working copy first.')
    }
    sha = head
  }
  if (!SHA_RE.test(sha)) {
    throw new Error(`Invalid commit reference: ${sha}`)
  }

  if (!(await isCommit(repoPath, sha))) {
    throw new Error(`Commit not found in this repository: ${sha.slice(0, 12)}`)
  }

  const showOut = await gitOk(repoPath, [
    'show',
    '--no-patch',
    '--decorate=full',
    '--format=' + DETAIL_LOG_FORMAT,
    sha
  ])
  const [header] = showOut.split('\x1e')
  const parts = (header || showOut).split('\x1f')
  const commit: Commit = {
    sha: parts[0] || sha,
    shortSha: parts[1] || sha.slice(0, 7),
    parents: parts[2] ? parts[2].split(' ').filter(Boolean) : [],
    subject: parts[3] || '',
    body: parts[4] || '',
    authorName: parts[5] || '',
    authorEmail: parts[6] || '',
    authoredAt: parts[7] || '',
    refs: parseRefs(parts[8] || '')
  }

  // -z: raw (unquoted) paths; --root: list the initial commit's files; -M: detect renames.
  const changes = await gitOk(repoPath, [
    'diff-tree',
    '-z',
    '--no-commit-id',
    '--raw',
    '--no-ext-diff',
    '--no-textconv',
    '-r',
    '-M',
    '--root',
    '-m',
    '--first-parent',
    sha
  ])

  const files = parseRawZ(changes)
  return {
    commit: decorateCommitsWithColors([commit])[0]!,
    ...limitFileList(files, MAX_DETAIL_FILES)
  }
}

/** Files listed for one commit; the inspector's list is windowed, but every row still crosses IPC. */
const MAX_DETAIL_FILES = 20_000

/** The first `max` files, and how many were left out (only when some were). */
export function limitFileList<T>(files: T[], max: number): { files: T[]; omittedFiles?: number } {
  if (files.length <= max) return { files }
  return { files: files.slice(0, max), omittedFiles: files.length - max }
}

function mapNameStatus(s: string): FileChange['status'] {
  if (s.startsWith('A')) return 'added'
  if (s.startsWith('D')) return 'deleted'
  if (s.startsWith('R')) return 'renamed'
  if (s.startsWith('C')) return 'copied'
  if (s.startsWith('U')) return 'unmerged'
  if (s.startsWith('T')) return 'typechange'
  return 'modified'
}

/** Parse `--name-status -z` output: `S\0path\0`, or `R100\0old\0new\0` for renames/copies. */
export function parseNameStatusZ(out: string): FileChange[] {
  const tokens = out.split('\0')
  const files: FileChange[] = []
  let i = 0
  while (i < tokens.length) {
    const status = tokens[i++]
    if (!status) continue
    if (status[0] === 'R' || status[0] === 'C') {
      const oldPath = tokens[i++]
      const path = tokens[i++]
      if (path) files.push({ path, oldPath, status: mapNameStatus(status) })
    } else {
      const path = tokens[i++]
      if (path) files.push({ path, status: mapNameStatus(status) })
    }
  }
  return files
}

/**
 * Parse `--raw -z` output: `:<old mode> <new mode> <old id> <new id> S\0path\0`, with a second path for renames and
 * copies. Unlike `--name-status` it has the modes, which tell submodules from files.
 */
export function parseRawZ(out: string): FileChange[] {
  const tokens = out.split('\0')
  const files: FileChange[] = []
  let i = 0
  while (i < tokens.length) {
    const header = tokens[i++]
    if (!header?.startsWith(':')) continue
    const [oldMode = '', newMode, , , status = ''] = header.slice(1).split(' ')
    const oldPath = status[0] === 'R' || status[0] === 'C' ? tokens[i++] : undefined
    const path = tokens[i++]
    if (!path) continue
    files.push({
      path,
      ...(oldPath !== undefined && { oldPath }),
      status: mapNameStatus(status),
      ...((oldMode === GITLINK_MODE || newMode === GITLINK_MODE) && { submodule: true })
    })
  }
  return files
}

/** Keep Monaco responsive; full package-lock-sized buffers stall the DiffEditor. */
const MAX_DIFF_CHARS = 180_000
/** Byte budget roughly matching MAX_DIFF_CHARS for UTF-8 text. */
const MAX_DIFF_BYTES = MAX_DIFF_CHARS * 4

function capDiffText(text: string): string {
  if (text.length <= MAX_DIFF_CHARS) return text
  return `${text.slice(0, MAX_DIFF_CHARS)}\n\n… [truncated for display — file is larger]\n`
}

async function gitBlobSize(repoPath: string, spec: string): Promise<number | null> {
  const result = await runGit({ cwd: repoPath, args: ['cat-file', '-s', spec] })
  if (result.code !== 0) return null
  const n = Number(result.stdout.trim())
  return Number.isFinite(n) ? n : null
}

/** `exists` tells an empty file from a `spec` that names no blob; both have empty text. */
interface BlobText {
  text: string
  binary: boolean
  exists: boolean
}

/**
 * Read a git blob as text without buffering multi‑MB files first.
 * One the repository's object reader does not hand over (see object-reader) is probed for its size with
 * `cat-file -s`, then streamed from a capped `git show`.
 */
async function readGitBlobText(repoPath: string, spec: string): Promise<BlobText> {
  const object = await readObject(repoPath, spec, MAX_DIFF_BYTES)
  if (object && !object.found) return { text: '', binary: false, exists: false }
  if (object?.type === 'blob' && object.content) {
    if (object.content.includes(0)) return { text: '', binary: true, exists: true }
    return { text: capDiffText(object.content.toString('utf8')), binary: false, exists: true }
  }
  const size = await gitBlobSize(repoPath, spec)
  if (size === null) return { text: '', binary: false, exists: false }
  if (size === 0) return { text: '', binary: false, exists: true }

  const shown = await readGitShowCapped(repoPath, spec, MAX_DIFF_BYTES)
  if (!shown.ok && shown.buffer.length === 0) return { text: '', binary: false, exists: true }
  if (shown.binary) return { text: '', binary: true, exists: true }
  return { text: capDiffText(shown.buffer.toString('utf8')), binary: false, exists: true }
}

/** A file as it was in a commit, up to `maxBytes`; stops at the first NUL byte of a larger one. */
export async function readRevisionFile(repoPath: string, sha: string, path: string, maxBytes: number): Promise<CappedGitOutput> {
  const spec = `${sha}:${path}`
  const object = await readObject(repoPath, spec, maxBytes)
  if (object?.found && object.type === 'blob' && object.content) {
    return { buffer: object.content, binary: object.content.includes(0), truncated: false, ok: true }
  }
  return readGitShowCapped(repoPath, spec, maxBytes)
}

async function readWorktreeFileCapped(
  repoPath: string,
  path: string
): Promise<{ text: string; binary: boolean }> {
  const file = await readRepoFile(repoPath, path, MAX_DIFF_BYTES)
  if (!file.exists || file.buffer.length === 0) return { text: '', binary: false }
  if (file.buffer.includes(0)) return { text: '', binary: true }
  return { text: capDiffText(file.buffer.toString('utf8')), binary: false }
}

async function worktreeFileSize(repoPath: string, path: string): Promise<number | null> {
  const file = await readRepoFile(repoPath, path, 0)
  return file.exists ? file.size : null
}

/** Image types the diff pane previews, by extension. */
const IMAGE_MIME: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  bmp: 'image/bmp',
  ico: 'image/x-icon',
  avif: 'image/avif',
  svg: 'image/svg+xml'
}
/** Larger image versions are not sent to the renderer; the pane says how big they are instead. */
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024

export function imageMimeFor(path: string): string | null {
  const dot = path.lastIndexOf('.')
  if (dot < 0 || dot < path.lastIndexOf('/')) return null
  return IMAGE_MIME[path.slice(dot + 1).toLowerCase()] ?? null
}

function imageSide(mime: string, buffer: Buffer, bytes: number, complete: boolean): ImageSide {
  if (!complete || bytes > MAX_IMAGE_BYTES) return { dataUrl: null, bytes }
  return { dataUrl: `data:${mime};base64,${buffer.toString('base64')}`, bytes }
}

/** One version of an image from the object store; null when `spec` names no blob. */
async function readGitBlobImage(repoPath: string, spec: string, mime: string): Promise<ImageSide | null> {
  const object = await readObject(repoPath, spec, MAX_IMAGE_BYTES)
  if (object && !object.found) return null
  if (object?.type === 'blob') return imageSide(mime, object.content ?? Buffer.alloc(0), object.size, object.content !== null)
  const size = await gitBlobSize(repoPath, spec)
  if (size === null) return null
  if (size > MAX_IMAGE_BYTES) return { dataUrl: null, bytes: size }
  const blob = await readGitBlobCapped(repoPath, spec, MAX_IMAGE_BYTES)
  return imageSide(mime, blob.buffer, size, blob.ok && blob.buffer.length === size)
}

async function readWorktreeImage(repoPath: string, path: string, mime: string): Promise<ImageSide | null> {
  const file = await readRepoFile(repoPath, path, MAX_IMAGE_BYTES)
  if (!file.exists) return null
  return imageSide(mime, file.buffer, file.size, !file.truncated)
}

async function imagePreview(
  readOld: (mime: string) => Promise<ImageSide | null>,
  readNew: (mime: string) => Promise<ImageSide | null>,
  path: string
): Promise<ImagePreview | undefined> {
  const mime = imageMimeFor(path)
  if (!mime) return undefined
  const [old, neu] = await Promise.all([readOld(mime), readNew(mime)])
  return { old, new: neu }
}

export async function getFileDiff(
  repoPath: string,
  sha: string,
  path: string,
  parentIndex = 0,
  oldPath?: string,
  /** The parent at `parentIndex` when the caller has it (null for a root commit): no Git to look it up. */
  knownParent?: string | null
): Promise<DiffResult> {
  assertSha(sha)
  resolveRepoPath(repoPath, path)
  if (oldPath) resolveRepoPath(repoPath, oldPath)
  if (knownParent) assertSha(knownParent)
  let parent = knownParent
  if (parent === undefined) {
    const parentsOut = await gitOk(repoPath, ['rev-list', '--parents', '-n', '1', sha])
    const tokens = parentsOut.trim().split(/\s+/)
    parent = tokens.slice(1)[parentIndex]
  }

  return getTreeFileDiff(repoPath, parent ?? null, sha, path, oldPath)
}

/** Read the same bounded text/image previews for any two immutable snapshots. */
export async function getTreeFileDiff(
  repoPath: string, baseSha: string | null, targetSha: string, path: string, oldPath?: string
): Promise<DiffResult> {
  if (baseSha) assertSha(baseSha)
  assertSha(targetSha)
  resolveRepoPath(repoPath, path)
  if (oldPath) resolveRepoPath(repoPath, oldPath)
  const oldSpec = baseSha ? `${baseSha}:${oldPath || path}` : null
  const newSpec = `${targetSha}:${path}`
  const [oldSide, newSide, image] = await Promise.all([
    oldSpec ? readGitBlobText(repoPath, oldSpec) : { text: '', binary: false },
    readGitBlobText(repoPath, newSpec),
    imagePreview(
      async (mime) => (oldSpec ? readGitBlobImage(repoPath, oldSpec, mime) : null),
      (mime) => readGitBlobImage(repoPath, newSpec, mime),
      path
    )
  ])
  if (mayBeSubmodule(newSide)) {
    const submodule = await submoduleChangeInTrees(repoPath, baseSha, targetSha, path, oldPath)
    if (submodule) return withoutText(path, { submodule })
  }
  const lfs = await lfsChange(
    { text: oldSide.text, size: async () => (oldSpec ? gitBlobSize(repoPath, oldSpec) : null) },
    { text: newSide.text, size: () => gitBlobSize(repoPath, newSpec) }
  )
  if (lfs) return withoutText(path, { lfs })
  const binary = oldSide.binary || newSide.binary
  return {
    path,
    oldText: binary ? '' : oldSide.text,
    newText: binary ? '' : newSide.text,
    binary,
    ...(image && { image })
  }
}

/**
 * Whether to ask Git if this is a submodule. One has no blob, and in the work tree it is a folder, so it reads like a
 * missing file; or like a commit, in a repository that has the submodule's commits as its own.
 */
function mayBeSubmodule({ text, binary }: { text: string; binary: boolean }): boolean {
  return !binary && (!text || /^commit [0-9a-f]{40}/.test(text))
}

/** A submodule, a nested repository or an LFS file: described in words, without texts, images or hunks. */
function withoutText(path: string, about: Pick<DiffResult, 'submodule' | 'nestedRepo' | 'lfs'>): DiffResult {
  return { path, oldText: '', newText: '', binary: false, ...about }
}

async function blobAtHead(repoPath: string, path: string): Promise<BlobText> {
  return readGitBlobText(repoPath, `HEAD:${path}`)
}

async function blobInIndex(repoPath: string, path: string): Promise<BlobText> {
  return readGitBlobText(repoPath, `:${path}`)
}

/** What a working-tree diff compares: names of Git's versions; `null` when there is none, or it is the work-tree file. */
interface DiffSides {
  old: string | null
  new: string | null
}

/**
 * The versions behind a file's staged or unstaged changes, by names an object reader takes: it cannot read the
 * index (`:path`), but the diff itself says which blobs it is between.
 */
async function diffSides(
  repoPath: string,
  path: string,
  side: 'staged' | 'unstaged',
  blobs: DiffSides | null
): Promise<DiffSides> {
  if (side === 'staged') {
    if (blobs) return blobs
    return { old: `HEAD:${path}`, new: await indexBlobId(repoPath, path) }
  }
  // HEAD stands in when the index has no normal entry; see getWorkingTreeDiff.
  return { old: blobs?.old ?? (await indexBlobId(repoPath, path)) ?? `HEAD:${path}`, new: null }
}

/** The blob of a path's normal index entry (stage 0). */
async function indexBlobId(repoPath: string, path: string): Promise<string | null> {
  const out = await gitOk(repoPath, ['--literal-pathspecs', 'ls-files', '-s', '-z', '--', path])
  for (const record of out.split('\0')) {
    const entry = /^(\d+) ([0-9a-f]+) 0\t([\s\S]+)$/.exec(record)
    // A folder's name lists the files below it. A submodule's entry names a commit of another repository.
    if (entry && entry[3] === path && entry[1] !== '160000') return entry[2]!
  }
  return null
}

/** `getWorkingTreeDiff` with an object reader: one Git process for the diff, and seldom one for the index entry. */
async function readWorkingTreeDiff(repoPath: string, path: string, side: 'staged' | 'unstaged'): Promise<DiffResult> {
  const { hunks, blobs } = await getDiffHunksAndBlobs(repoPath, path, side).catch(() => ({ hunks: undefined, blobs: null }))
  const names = await diffSides(repoPath, path, side, blobs)
  const readSide = async (name: string | null): Promise<{ text: string; binary: boolean }> =>
    name ? readGitBlobText(repoPath, name) : { text: '', binary: false }
  const [oldSide, newSide, image] = await Promise.all([
    readSide(names.old),
    side === 'staged' ? readSide(names.new) : readWorktreeFileCapped(repoPath, path),
    imagePreview(
      async (mime) => (names.old ? readGitBlobImage(repoPath, names.old, mime) : null),
      async (mime) => {
        if (side === 'unstaged') return readWorktreeImage(repoPath, path, mime)
        return names.new ? readGitBlobImage(repoPath, names.new, mime) : null
      },
      path
    )
  ])
  return workingTreeDiffResult(repoPath, path, side, oldSide, newSide, image, hunks)
}

/** What both ways of reading a working-tree diff return: a submodule or an LFS file in words, else the texts. */
async function workingTreeDiffResult(
  repoPath: string,
  path: string,
  side: 'staged' | 'unstaged',
  oldSide: { text: string; binary: boolean },
  newSide: { text: string; binary: boolean },
  image: ImagePreview | undefined,
  hunks: DiffResult['hunks']
): Promise<DiffResult> {
  if (mayBeSubmodule(newSide)) {
    const about = await workTreeSubmodule(repoPath, path, side).catch(() => undefined)
    if (about) return withoutText(path, about)
  }
  const sizeInHead = (): Promise<number | null> => gitBlobSize(repoPath, `HEAD:${path}`)
  const sizeInIndex = (): Promise<number | null> => gitBlobSize(repoPath, `:${path}`)
  const lfs = await lfsChange(
    { text: oldSide.text, size: side === 'staged' ? sizeInHead : async () => (await sizeInIndex()) ?? sizeInHead() },
    { text: newSide.text, size: side === 'staged' ? sizeInIndex : () => worktreeFileSize(repoPath, path) }
  )
  if (lfs) return withoutText(path, { lfs })
  const binary = oldSide.binary || newSide.binary
  return {
    path,
    oldText: binary ? '' : oldSide.text,
    newText: binary ? '' : newSide.text,
    binary,
    ...(image && { image }),
    ...(hunks && !binary && { hunks })
  }
}

export async function getWorkingTreeDiff(
  repoPath: string,
  path: string,
  side: 'staged' | 'unstaged'
): Promise<DiffResult> {
  resolveRepoPath(repoPath, path)
  if (await canReadObjects(repoPath)) return readWorkingTreeDiff(repoPath, path, side)

  const readTexts = async (): Promise<[{ text: string; binary: boolean }, { text: string; binary: boolean }]> => {
    if (side === 'staged') return Promise.all([blobAtHead(repoPath, path), blobInIndex(repoPath, path)])
    const indexBlob = await blobInIndex(repoPath, path)
    // HEAD stands in only when the index has no normal entry: a conflicted path (it has stages 1-3 instead),
    // or a file whose deletion is staged but which is in the work tree again. An untracked file is in neither.
    // An entry with empty content is a real version, and the one the hunks are against.
    const oldSide = indexBlob.exists ? indexBlob : await blobAtHead(repoPath, path)
    return [oldSide, await readWorktreeFileCapped(repoPath, path)]
  }
  const readImage = (): Promise<ImagePreview | undefined> =>
    side === 'staged'
      ? imagePreview(
          (mime) => readGitBlobImage(repoPath, `HEAD:${path}`, mime),
          (mime) => readGitBlobImage(repoPath, `:${path}`, mime),
          path
        )
      : imagePreview(
          // Unstaged changes are against the index; a path missing there falls back to HEAD, as for text.
          async (mime) =>
            (await readGitBlobImage(repoPath, `:${path}`, mime)) ?? readGitBlobImage(repoPath, `HEAD:${path}`, mime),
          (mime) => readWorktreeImage(repoPath, path, mime),
          path
        )

  const [[oldSide, newSide], image, hunks] = await Promise.all([
    readTexts(),
    readImage(),
    // Without hunks the file is still shown and staged as a whole.
    getDiffHunks(repoPath, path, side).catch(() => undefined)
  ])
  return workingTreeDiffResult(repoPath, path, side, oldSide, newSide, image, hunks)
}
