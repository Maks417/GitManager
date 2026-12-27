import { isUtf8 } from 'buffer'
import { mkdir, writeFile } from 'fs/promises'
import { dirname } from 'path'
import type { ConflictFile, LfsSide, LineRange, MergeSides, SideChange } from '@shared/ipc'
import { parseLfsPointer, type LfsPointer } from '@shared/lfs-pointer'
import { readGitShowCapped } from '../git-runner'
import { readRepoFile, resolveRepoPath, resolveRepoPathForWrite, type RepoFileRead } from './guards'
import { gitOk } from './shared'
import { conflictedSubmodule, GITLINK_MODE } from './submodules'

/** Monaco can't usefully edit more than this; larger conflicts are resolved by taking a side. */
const MAX_MERGE_BYTES = 8 * 1024 * 1024
/** The renderer's syntax-color limit (HIGHLIGHT_MAX_CHARS); larger sides are shown without changed-line marks. */
const MAX_CHANGE_MARK_CHARS = 1_000_000

/** The commit each stage of a conflicted submodule names; a stage that is a file, or missing, is left out. */
type GitlinkStages = Partial<Record<1 | 2 | 3, string>>

async function gitlinkStages(repoPath: string, path: string): Promise<GitlinkStages> {
  const stages: GitlinkStages = {}
  for (const record of (await gitOk(repoPath, ['--literal-pathspecs', 'ls-files', '-u', '-z', '--', path])).split('\0')) {
    const m = /^160000 ([0-9a-f]+) ([123])\t([\s\S]+)$/.exec(record)
    if (m?.[3] === path) stages[Number(m[2]) as 1 | 2 | 3] = m[1]!
  }
  return stages
}

export async function listConflictFiles(repoPath: string): Promise<ConflictFile[]> {
  const out = await gitOk(repoPath, ['ls-files', '-u', '-z'])
  const byPath = new Map<string, ConflictFile>()
  for (const record of out.split('\0')) {
    // <mode> SP <object> SP <stage> TAB <path>
    const m = /^(\d+) [0-9a-f]+ ([123])\t([\s\S]+)$/.exec(record)
    if (!m) continue
    const stage = Number(m[2])
    const path = m[3]!
    const entry = byPath.get(path) || { path, hasBase: false, hasOurs: false, hasTheirs: false }
    if (m[1] === GITLINK_MODE) entry.submodule = true
    if (stage === 1) entry.hasBase = true
    if (stage === 2) entry.hasOurs = true
    if (stage === 3) entry.hasTheirs = true
    byPath.set(path, entry)
  }
  return [...byPath.values()]
}

interface StageRead {
  exists: boolean
  buffer: Buffer
  binary: boolean
  tooLarge: boolean
}

async function readStage(repoPath: string, stage: 1 | 2 | 3, path: string): Promise<StageRead> {
  const shown = await readGitShowCapped(repoPath, `:${stage}:${path}`, MAX_MERGE_BYTES)
  if (!shown.ok) return { exists: false, buffer: Buffer.alloc(0), binary: false, tooLarge: false }
  const tooLarge = shown.truncated || shown.buffer.length >= MAX_MERGE_BYTES
  return { exists: true, buffer: shown.buffer, binary: shown.binary, tooLarge }
}

interface ConflictContent {
  base: StageRead
  ours: StageRead
  theirs: StageRead
  working: RepoFileRead
  /** At most one of these is set; any of them means the file can only be resolved by taking a side. */
  binary: boolean
  tooLarge: boolean
  notUtf8: boolean
}

/** Every version of a conflicted file, and whether its text can be edited without changing bytes nobody touched. */
async function readConflict(repoPath: string, path: string): Promise<ConflictContent> {
  const [base, ours, theirs, working] = await Promise.all([
    readStage(repoPath, 1, path),
    readStage(repoPath, 2, path),
    readStage(repoPath, 3, path),
    // Git leaves the auto-merged file in the work tree, with markers only around real conflicts.
    // Index stage 0 does not exist for conflicted paths, so it must be read from disk.
    readRepoFile(repoPath, path, MAX_MERGE_BYTES)
  ])
  const versions = [base, ours, theirs, working]
  const binary = base.binary || ours.binary || theirs.binary || working.buffer.includes(0)
  const tooLarge = !binary && (base.tooLarge || ours.tooLarge || theirs.tooLarge || working.truncated)
  // Decoding other encodings turns their bytes into U+FFFD, which saving would write over the whole file.
  // Only checked on whole files: a cut-off one may end in the middle of a character.
  const notUtf8 = !binary && !tooLarge && versions.some((v) => !isUtf8(v.buffer))
  return { base, ours, theirs, working, binary, tooLarge, notUtf8 }
}

const HUNK_HEADER_RE = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/

/** A hunk header's `start,count` as a range; with no lines, the header names the line before the gap. */
function headerRange(start: string, count: string | undefined): LineRange {
  const first = Number(start)
  const lines = count === undefined ? 1 : Number(count)
  return lines === 0 ? { start: first + 1, end: first + 1 } : { start: first, end: first + lines }
}

/**
 * The blocks of stage `side` that differ from the base stage, from a zero-context diff of the two blobs. Removed lines
 * become an empty range in the side, added lines an empty range in the base.
 */
async function changesFromBase(repoPath: string, side: 2 | 3, path: string): Promise<SideChange[]> {
  const out = await gitOk(repoPath, [
    'diff',
    '--no-color',
    '--no-ext-diff',
    '--no-textconv',
    '-U0',
    `:1:${path}`,
    `:${side}:${path}`
  ])
  const changes: SideChange[] = []
  for (const line of out.split('\n')) {
    const m = HUNK_HEADER_RE.exec(line)
    if (m) changes.push({ base: headerRange(m[1]!, m[2]), side: headerRange(m[3]!, m[4]) })
  }
  return changes
}

/** Both sides of a conflict in a Git LFS file; undefined when neither is a pointer. */
function lfsSides(ours: StageRead, theirs: StageRead): MergeSides['lfs'] {
  const [oursPointer, theirsPointer] = [ours, theirs].map((side) => parseLfsPointer(side.buffer.toString('utf8', 0, 2048)))
  if (!oursPointer && !theirsPointer) return undefined
  const side = (read: StageRead, pointer: LfsPointer | null | undefined): LfsSide | null =>
    pointer ?? (read.exists ? { oid: null, size: read.buffer.length } : null)
  return { ours: side(ours, oursPointer), theirs: side(theirs, theirsPointer) }
}

export async function getMergeSides(repoPath: string, path: string): Promise<MergeSides> {
  resolveRepoPath(repoPath, path)
  const links = await gitlinkStages(repoPath, path)
  const wholeOnly = { path, base: '', ours: '', theirs: '', result: '', oursChanges: [], theirsChanges: [], binary: false, tooLarge: false, notUtf8: false }
  if (links[2] || links[3]) {
    return { ...wholeOnly, submodule: await conflictedSubmodule(repoPath, path, links[2] ?? null, links[3] ?? null) }
  }
  const { base, ours, theirs, working, binary, tooLarge, notUtf8 } = await readConflict(repoPath, path)
  const lfs = lfsSides(ours, theirs)
  if (lfs) return { ...wholeOnly, lfs }
  const editable = !binary && !tooLarge && !notUtf8
  // Keeps a byte order mark as U+FEFF, so it is written back on save.
  const text = (buffer: Buffer): string => (editable ? buffer.toString('utf8') : '')
  const sides = { base: text(base.buffer), ours: text(ours.buffer), theirs: text(theirs.buffer) }
  // Marking changed lines is a guide, like syntax colors, and is left out for the same large files.
  const marksChanges =
    editable && base.exists && Math.max(sides.base.length, sides.ours.length, sides.theirs.length) <= MAX_CHANGE_MARK_CHARS
  const [oursChanges, theirsChanges] = await Promise.all([
    marksChanges && ours.exists ? changesFromBase(repoPath, 2, path) : [],
    marksChanges && theirs.exists ? changesFromBase(repoPath, 3, path) : []
  ])
  return {
    path,
    ...sides,
    result: text(working.buffer),
    oursChanges,
    theirsChanges,
    binary,
    tooLarge,
    notUtf8
  }
}

/** Only a file Git lists as conflicted may be written: anything else is not a merge result. */
async function assertUnmerged(repoPath: string, path: string): Promise<void> {
  const out = await gitOk(repoPath, ['--literal-pathspecs', 'ls-files', '-u', '-z', '--', path])
  // A folder's name lists the conflicts below it, so the path itself has to match.
  if (!out.split('\0').some((record) => record.slice(record.indexOf('\t') + 1) === path)) {
    throw new Error(`No unresolved conflict for ${path}`)
  }
}

export async function saveMergeResult(repoPath: string, path: string, content: string): Promise<void> {
  const full = await resolveRepoPathForWrite(repoPath, path)
  await assertUnmerged(repoPath, path)
  // The editor doesn't offer these files, but one that changed since it was opened must not be overwritten either.
  const links = await gitlinkStages(repoPath, path)
  if (links[2] || links[3]) throw new Error(`${path} is a submodule, so there is no text to save. Take ours or theirs.`)
  const { ours, theirs, binary, tooLarge, notUtf8 } = await readConflict(repoPath, path)
  const lfs = lfsSides(ours, theirs) !== undefined
  if (lfs || binary || tooLarge || notUtf8) {
    const why = lfs ? 'is a Git LFS file' : binary ? 'is a binary file' : tooLarge ? 'is too large to edit here' : 'is not UTF-8 text'
    throw new Error(`${path} ${why}, so the edited result can't be saved. Take ours or theirs.`)
  }
  await mkdir(dirname(full), { recursive: true })
  await writeFile(full, content, 'utf8')
  await gitOk(repoPath, ['--literal-pathspecs', 'add', '--', path])
}

/**
 * Resolve a conflicted path by taking one side as a whole file. When that side deleted
 * the file (modify/delete conflict) the resolution is the deletion.
 */
export async function resolveConflictSide(
  repoPath: string,
  path: string,
  side: 'ours' | 'theirs'
): Promise<void> {
  resolveRepoPath(repoPath, path)
  if (side !== 'ours' && side !== 'theirs') throw new Error(`Invalid conflict side: ${String(side)}`)
  const conflict = (await listConflictFiles(repoPath)).find((c) => c.path === path)
  if (!conflict) throw new Error(`No unresolved conflict for ${path}`)
  const sidePresent = side === 'ours' ? conflict.hasOurs : conflict.hasTheirs
  const links: GitlinkStages = conflict.submodule ? await gitlinkStages(repoPath, path) : {}
  const commit = links[side === 'ours' ? 2 : 3]
  if (commit) {
    // `git add` would record what is checked out in the submodule, whichever side was picked. Nothing is checked out here.
    await gitOk(repoPath, ['update-index', '--cacheinfo', `${GITLINK_MODE},${commit},${path}`])
    return
  }
  if (!sidePresent && conflict.submodule) {
    // Only the entry goes: the submodule's folder may hold work that is nowhere else.
    await gitOk(repoPath, ['--literal-pathspecs', 'rm', '--cached', '--quiet', '-f', '--', path])
    return
  }
  if (!sidePresent) {
    await gitOk(repoPath, ['--literal-pathspecs', 'rm', '--quiet', '--', path])
    return
  }
  await gitOk(repoPath, ['--literal-pathspecs', 'checkout', `--${side}`, '--', path])
  await gitOk(repoPath, ['--literal-pathspecs', 'add', '--', path])
}
