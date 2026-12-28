import type { Stats } from 'fs'
import { lstat } from 'fs/promises'
import { normalize } from 'path'
import type { StatusEntry } from '@shared/ipc'
import { NOTHING_STAGED_COMMIT } from '@shared/git-messages'
import { resolveRepoPath } from './guards'
import { gitOk, resolveHeadSha, runGit } from './shared'
import { saveCommitRecovery, saveWorktreeRecovery } from './recovery'
import { assertNoNestedRepos, GITLINK_MODE, markNestedRepos, submodulesAmong } from './submodules'

/**
 * More new files than this and each new folder is listed as one `folder/` entry instead, as `git status` shows
 * them by default: usually a dependency or build folder that nobody ignored, too big to list file by file.
 */
export const UNTRACKED_FILES_LIMIT = 5000

/** Status output this long is not read further: it can only be a flood of new files. */
const MAX_LISTED_STATUS_CHARS = 20_000_000

/** How long a repository with too many new files skips listing them one by one, before trying again. */
const UNTRACKED_RECHECK_MS = 60_000

/**
 * Repositories whose last one-by-one listing found too many new files: how many (Infinity when the
 * output was cut off) and when. Until the recheck, status goes straight to the folder listing instead
 * of walking every new file only to throw the result away, on every refresh.
 */
const tooManyUntracked = new Map<string, { count: number; at: number }>()

/**
 * Staged, changed, conflicted and new paths. New files are listed one by one, also inside new folders, unless
 * there are more than `untrackedLimit` of them. Stage and Discard accept a whole `folder/` entry too.
 */
export async function getStatus(
  repoPath: string,
  { untrackedLimit = UNTRACKED_FILES_LIMIT }: { untrackedLimit?: number } = {}
): Promise<StatusEntry[]> {
  const args = ['status', '--porcelain=v2', '-z']
  const key = normalize(repoPath).toLowerCase()
  const known = tooManyUntracked.get(key)
  if (!known || known.count <= untrackedLimit || Date.now() - known.at >= UNTRACKED_RECHECK_MS) {
    const listed = await runGit({
      cwd: repoPath,
      args: [...args, '--untracked-files=all'],
      maxStdoutChars: MAX_LISTED_STATUS_CHARS
    })
    if (listed.code !== 0) throw new Error(listed.stderr.trim() || `git status failed (${listed.code})`)
    let count = Infinity
    if (listed.stdout.length < MAX_LISTED_STATUS_CHARS) {
      const entries = parseStatus(listed.stdout)
      count = entries.filter((entry) => entry.untracked).length
      if (count <= untrackedLimit) {
        tooManyUntracked.delete(key)
        return markNestedRepos(repoPath, entries)
      }
    }
    tooManyUntracked.set(key, { count, at: Date.now() })
  }
  return markNestedRepos(repoPath, parseStatus(await gitOk(repoPath, [...args, '--untracked-files=normal'])))
}

/** The submodule field of a status record, `N...` for a file or `S<c><m><u>`; `inIndex` and `inWorkTree` are modes. */
function submoduleFields(field = '', inIndex = '', inWorkTree = ''): Pick<StatusEntry, 'submodule' | 'nestedRepo'> {
  if (!field.startsWith('S')) return {}
  return {
    submodule: {
      newCommits: field[1] === 'C',
      modifiedContent: field[2] === 'M',
      untrackedContent: field[3] === 'U'
    },
    // Another repository in the place of a file, unless `.gitmodules` names it; markNestedRepos finds out.
    ...(inWorkTree === GITLINK_MODE && inIndex !== GITLINK_MODE && { nestedRepo: true })
  }
}

function parseStatus(out: string): StatusEntry[] {
  // -z: records are NUL-terminated with raw paths; a rename record is followed by its original path.
  const records = out.split('\0')
  const entries: StatusEntry[] = []

  for (let i = 0; i < records.length; i++) {
    const line = records[i]
    if (!line) continue
    if (line.startsWith('1 ') || line.startsWith('2 ')) {
      const parts = line.split(' ')
      const xy = parts[1] ?? ''
      const path = parts.slice(line.startsWith('2 ') ? 9 : 8).join(' ')
      // A rename or copy record is followed by the path it came from.
      const oldPath = line.startsWith('2 ') ? records[++i] : undefined
      const indexStatus = xy[0] ?? ''
      const workTreeStatus = xy[1] ?? ''
      entries.push({
        path,
        ...(oldPath === undefined ? {} : { oldPath }),
        indexStatus,
        workTreeStatus,
        staged: indexStatus !== '.',
        unstaged: workTreeStatus !== '.',
        untracked: false,
        conflicted: false,
        ...submoduleFields(parts[2], parts[4], parts[5])
      })
    } else if (line.startsWith('u ')) {
      const parts = line.split(' ')
      const path = parts.slice(10).join(' ')
      entries.push({
        path,
        indexStatus: 'U',
        workTreeStatus: 'U',
        staged: false,
        unstaged: true,
        untracked: false,
        conflicted: true,
        ...submoduleFields(parts[2])
      })
    } else if (line.startsWith('? ')) {
      entries.push({
        path: line.slice(2),
        indexStatus: '?',
        workTreeStatus: '?',
        staged: false,
        unstaged: true,
        untracked: true,
        conflicted: false
      })
    }
  }
  return entries
}

/** The subset of repo-relative `paths` that Git ignores. Tracked files are never reported. */
export async function filterIgnoredPaths(repoPath: string, paths: string[]): Promise<string[]> {
  if (!paths.length) return []
  const result = await runGit({
    cwd: repoPath,
    args: ['check-ignore', '-z', '--stdin'],
    input: `${paths.join('\0')}\0`
  })
  // Exit 1 means none of the paths are ignored; anything higher is an error.
  if (result.code > 1) throw new Error(result.stderr || `git check-ignore failed (${result.code})`)
  return result.stdout.split('\0').filter(Boolean)
}

/**
 * Of these existing folders (repo-relative, no trailing slash), the ones Git excludes by name and that hold no
 * tracked file: nothing changed inside them can show in status, since Git never re-includes a path below an
 * excluded folder. A folder whose rules only match its entries (`logs/*`, where `!logs/keep` may re-include
 * one) is not excluded by name; only tracked files (added with `--force`) could still show, so those folders
 * are left out.
 */
export async function filterIgnoredFolders(repoPath: string, folders: string[]): Promise<string[]> {
  const ignored = await filterIgnoredPaths(repoPath, folders)
  if (!ignored.length) return []
  const tracked = await runGit({
    cwd: repoPath,
    args: ['ls-files', '-z', '--', ...ignored.map((folder) => `:(literal)${folder}/`)]
  })
  if (tracked.code !== 0) return []
  const holding = tracked.stdout.split('\0').filter(Boolean)
  return ignored.filter((folder) => !holding.some((path) => path.startsWith(`${folder}/`)))
}

/** Split pathspecs so each command line stays far below Windows' 32,767-character limit. */
export function chunkPaths(paths: string[], maxChars = 8000): string[][] {
  const chunks: string[][] = []
  let current: string[] = []
  let length = 0
  for (const path of paths) {
    if (current.length > 0 && length + path.length + 3 > maxChars) {
      chunks.push(current)
      current = []
      length = 0
    }
    current.push(path)
    length += path.length + 3
  }
  if (current.length > 0) chunks.push(current)
  return chunks
}

async function gitForPaths(repoPath: string, args: string[], paths: string[]): Promise<void> {
  for (const chunk of chunkPaths(paths)) {
    await gitOk(repoPath, ['--literal-pathspecs', ...args, '--', ...chunk])
  }
}

export async function stagePaths(repoPath: string, paths: string[]): Promise<void> {
  await assertNoNestedRepos(repoPath, chunkPaths(paths))
  await gitForPaths(repoPath, ['add'], paths)
}

/**
 * The old names of the staged renames among these paths. A rename is listed under its new name only, and
 * unstaging that alone would leave the old name staged as a deletion.
 */
async function renamedFrom(repoPath: string, paths: string[]): Promise<string[]> {
  const out = await gitOk(repoPath, ['diff', '--cached', '-M', '--name-status', '--diff-filter=R', '-z'])
  // `R<score>`, the old name and the new name, each a record of its own.
  const records = out.split('\0')
  const wanted = new Set(paths)
  const old: string[] = []
  for (let i = 0; i + 2 < records.length; i += 3) {
    const [from, to] = [records[i + 1], records[i + 2]]
    if (from && to && wanted.has(to) && !wanted.has(from)) old.push(from)
  }
  return old
}

export async function unstagePaths(repoPath: string, paths: string[]): Promise<void> {
  if (!paths.length) return
  // `git restore --staged` needs a commit; unborn repos (no HEAD) must use rm --cached.
  const head = await resolveHeadSha(repoPath)
  if (head) await gitForPaths(repoPath, ['restore', '--staged'], [...paths, ...(await renamedFrom(repoPath, paths))])
  else await gitForPaths(repoPath, ['rm', '--cached', '-f', '-q'], paths)
}

/** Restore tracked files in the work tree from the index (Discard for tracked changes). */
export async function restoreWorktree(repoPath: string, paths: string[]): Promise<void> {
  if (paths.length) {
    await saveWorktreeRecovery(repoPath, 'Before discarding tracked files', paths)
  }
  await gitForPaths(repoPath, ['restore', '--worktree'], paths)
}

/**
 * What Git does not track and would delete to put these tracked files back: a folder in the place of a file, with all
 * that is in it, or a file in the place of one of its folders. No backup holds those, so they go to the Trash first.
 */
async function inTheWayOf(repoPath: string, files: string[]): Promise<string[]> {
  const found = new Set<string>()
  const at = (path: string): Promise<Stats | null> => lstat(resolveRepoPath(repoPath, path)).catch(() => null)
  const folders = new Set<string>()
  for (const file of files) {
    const there = await at(file)
    if (there?.isDirectory()) found.add(file)
    if (there) continue
    for (let end = file.indexOf('/'); end >= 0; end = file.indexOf('/', end + 1)) folders.add(file.slice(0, end))
  }
  for (const folder of folders) if ((await at(folder))?.isFile()) found.add(folder)
  return [...found]
}

/**
 * Decide what Discard does per selected path: tracked paths are restored from the index, untracked
 * files and folders (e.g. `dir/`) are removed, and conflicted paths are left for the merge editor.
 * `inTheWay` must be gone before the restore, which would delete it.
 * Refuses submodules: Git restores no files in them, and what is changed in there belongs to another repository.
 */
export async function planDiscard(
  repoPath: string,
  paths: string[]
): Promise<{ restore: string[]; inTheWay: string[]; remove: string[]; conflicted: string[] }> {
  // Checked before anything is planned: a path Git does not track, such as `.git`, would go to the Trash.
  for (const path of paths) resolveRepoPath(repoPath, path)
  const tracked = new Set<string>()
  const unmerged = new Set<string>()
  const indexRecords: string[] = []
  for (const chunk of chunkPaths(paths)) {
    const args = ['--literal-pathspecs', 'ls-files', '-z']
    for (const record of (await gitOk(repoPath, [...args, '-s', '--', ...chunk])).split('\0')) {
      if (!record) continue
      indexRecords.push(record)
      tracked.add(record.slice(record.indexOf('\t') + 1))
    }
    for (const record of (await gitOk(repoPath, [...args, '-u', '--', ...chunk])).split('\0')) {
      const m = /\t([\s\S]+)$/.exec(record)
      if (m) unmerged.add(m[1]!)
    }
  }
  const covers = (files: Set<string>, path: string): boolean =>
    files.has(path) || (path.endsWith('/') && [...files].some((f) => f.startsWith(path)))

  const plan = { restore: [] as string[], remove: [] as string[], conflicted: [] as string[] }
  for (const path of paths) {
    if (covers(unmerged, path)) plan.conflicted.push(path)
    else if (covers(tracked, path)) plan.restore.push(path)
    else plan.remove.push(path)
  }
  const submodules = await submodulesAmong(repoPath, indexRecords, plan.restore)
  if (submodules.length > 0) {
    throw new Error(`Nothing was discarded. ${submodules.join(', ')}: discard changes to a submodule in the submodule itself.`)
  }
  const inTheWay = await inTheWayOf(repoPath, plan.restore.filter((path) => tracked.has(path)))
  // Selected on its own as well, or inside a folder that goes as a whole.
  const goesAlready = (path: string): boolean => inTheWay.some((way) => path === way || path.startsWith(`${way}/`))
  return { ...plan, inTheWay, remove: plan.remove.filter((path) => !goesAlready(path)) }
}

/** Maps raw `git commit` stderr into actionable UI copy. */
export function friendlyCommitError(raw: string, amend = false): string {
  if (/no changes added to commit|nothing added to commit/i.test(raw)) {
    return NOTHING_STAGED_COMMIT
  }
  if (/nothing to commit/i.test(raw)) {
    if (amend) return 'Nothing to amend — stage changes or edit the message and try again.'
    return 'Nothing to commit — the working tree is clean.'
  }
  return raw.trim() || 'Commit failed'
}

export async function commit(repoPath: string, message: string, amend = false): Promise<string> {
  if (amend) {
    await saveCommitRecovery(repoPath, 'Before amending the last commit')
  }
  const args = ['commit', '-m', message]
  if (amend) args.push('--amend')
  try {
    await gitOk(repoPath, args)
  } catch (err) {
    const raw = err instanceof Error ? err.message : String(err)
    throw new Error(friendlyCommitError(raw, amend))
  }
  const sha = await resolveHeadSha(repoPath)
  if (!sha) throw new Error('Commit succeeded but HEAD could not be resolved')
  return sha
}
