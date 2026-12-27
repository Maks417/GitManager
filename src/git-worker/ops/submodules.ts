/**
 * Submodules, and other repositories nested in the work tree. This module only reads: it never updates a submodule or
 * changes what is checked out in one, and runs nothing in there but `rev-parse`, `rev-list` and `log`.
 */
import { existsSync } from 'fs'
import { access, lstat, realpath } from 'fs/promises'
import { dirname, join } from 'path'
import type { DiffResult, StatusEntry, SubmoduleChange, SubmoduleCommit } from '@shared/ipc'
import { isPathInside } from '../path-utils'
import { resolveRepoPath } from './guards'
import { gitOk, runGit } from './shared'

/** The mode of a tree or index entry that names a commit of another repository: a submodule. */
export const GITLINK_MODE = '160000'

/** Commits listed for each direction of a submodule change. */
const MAX_LISTED_COMMITS = 20

const withoutSlash = (path: string): string => path.replace(/\/$/, '')

const exists = (path: string): Promise<boolean> =>
  access(path).then(
    () => true,
    () => false
  )

const hasOwnGitDir = (repoPath: string, path: string): Promise<boolean> => exists(join(repoPath, path, '.git'))

/** The folder of a submodule or nested repository that is checked out; null for one that is not, or behind a link. */
async function checkedOutFolder(repoPath: string, path: string): Promise<string | null> {
  const full = resolveRepoPath(repoPath, path)
  const [root, real] = await Promise.all([realpath(repoPath), realpath(full).catch(() => null)])
  const info = await lstat(full).catch(() => null)
  if (real === null || !info?.isDirectory() || !isPathInside(root, real)) return null
  // Without a `.git` of its own, Git would answer for the repository around it.
  return existsSync(join(full, '.git')) ? full : null
}

/** The folder of a repository inside this one, for opening it as a repository of its own. */
export async function nestedRepoFolder(repoPath: string, path: string): Promise<string> {
  const folder = await checkedOutFolder(repoPath, path)
  if (!folder) throw new Error(`${withoutSlash(path)} is not checked out here, so there is no repository to open.`)
  return folder
}

/**
 * Output of a read-only command in a submodule, or null when it fails. Its settings are those of another repository.
 * Of what they can name, these commands would only start a fetch of missing objects in a partial clone, which
 * GIT_NO_LAZY_FETCH refuses; signature checks are off for every command (see git-runner).
 */
async function readInSubmodule(folder: string, args: string[]): Promise<string | null> {
  const result = await runGit({
    cwd: folder,
    args,
    env: {
      GIT_NO_LAZY_FETCH: '1',
      // A damaged `.git` must not make Git answer for the repository around the submodule.
      GIT_CEILING_DIRECTORIES: dirname(folder)
    }
  }).catch(() => null)
  return result?.code === 0 ? result.stdout : null
}

async function listCommits(folder: string, args: string[]): Promise<SubmoduleCommit[] | null> {
  const out = await readInSubmodule(folder, ['log', '--no-patch', '--format=%H%x1f%s%x1e', ...args, '--'])
  if (out === null) return null
  return out.split('\x1e').flatMap((record) => {
    const [sha, subject = ''] = record.trim().split('\x1f')
    return sha ? [{ sha, subject }] : []
  })
}

interface SubmoduleSides {
  old: string | null
  new: string | null
  modifiedContent?: boolean
  untrackedContent?: boolean
  conflicted?: boolean
}

/** Adds subjects and the commits in between, where the submodule is checked out and has them. */
async function describeChange(repoPath: string, path: string, sides: SubmoduleSides): Promise<SubmoduleChange> {
  const change: SubmoduleChange = {
    old: sides.old === null ? null : { sha: sides.old, subject: null },
    new: sides.new === null ? null : { sha: sides.new, subject: null },
    checkedOut: false,
    counts: null,
    added: [],
    removed: [],
    modifiedContent: sides.modifiedContent ?? false,
    untrackedContent: sides.untrackedContent ?? false,
    conflicted: sides.conflicted ?? false
  }
  const folder = await checkedOutFolder(repoPath, path)
  if (!folder) return change
  change.checkedOut = true
  const { old, new: neu } = sides
  const both = old !== null && neu !== null && old !== neu
  const named = [old, neu].filter((sha) => sha !== null)
  if (named.length === 0) return change
  const [names, counted] = await Promise.all([
    listCommits(folder, ['--no-walk=unsorted', '--ignore-missing', ...named]),
    both ? readInSubmodule(folder, ['rev-list', '--left-right', '--count', `${old}...${neu}`, '--']) : null
  ])
  const subjects = new Map(names?.map((commit) => [commit.sha, commit.subject]))
  for (const side of [change.old, change.new]) if (side) side.subject = subjects.get(side.sha) ?? null
  const counts = /^(\d+)\s+(\d+)/.exec(counted ?? '')
  if (!counts) return change
  change.counts = { removed: Number(counts[1]), added: Number(counts[2]) }
  const list = async (count: number, range: string): Promise<SubmoduleCommit[]> =>
    count === 0 ? [] : ((await listCommits(folder, [`--max-count=${MAX_LISTED_COMMITS}`, range])) ?? [])
  ;[change.added, change.removed] = await Promise.all([
    list(change.counts.added, `${old}..${neu}`),
    list(change.counts.removed, `${neu}..${old}`)
  ])
  return change
}

/** The commit a tree names for a submodule at `path`, or null when it has none there. */
async function gitlinkIn(repoPath: string, treeish: string, path: string): Promise<string | null> {
  const args = ['--literal-pathspecs', 'ls-tree', '-z', '--full-tree', treeish, '--', path]
  const result = await runGit({ cwd: repoPath, args })
  return /^160000 commit ([0-9a-f]+)\t/.exec(result.stdout)?.[1] ?? null
}

/** The submodule change between two commits, when `path` is a submodule in either; undefined for a file. */
export async function submoduleChangeInTrees(
  repoPath: string,
  baseSha: string | null,
  targetSha: string,
  path: string,
  oldPath?: string
): Promise<SubmoduleChange | undefined> {
  const [old, neu] = await Promise.all([
    baseSha ? gitlinkIn(repoPath, baseSha, oldPath ?? path) : null,
    gitlinkIn(repoPath, targetSha, path)
  ])
  if (old === null && neu === null) return undefined
  return describeChange(repoPath, path, { old, new: neu })
}

/** Paths `.gitmodules` in the work tree names as submodules. Git does not follow `include` in a file named like this. */
async function declaredSubmodules(repoPath: string): Promise<Set<string>> {
  const result = await runGit({
    cwd: repoPath,
    args: ['config', '-z', '--file', '.gitmodules', '--get-regexp', '^submodule\\..*\\.path$']
  })
  // Fails when there is no such file, or no path in it.
  if (result.code !== 0) return new Set()
  return new Set(result.stdout.split('\0').map((record) => withoutSlash(record.slice(record.indexOf('\n') + 1))))
}

const FIELDS_BEFORE_PATH = { '1': 8, '2': 9, u: 10 } as const

/** What a status record of `path` says when it is a submodule or a nested repository. */
export async function workTreeSubmodule(
  repoPath: string,
  path: string,
  side: 'staged' | 'unstaged'
): Promise<Pick<DiffResult, 'submodule' | 'nestedRepo'> | undefined> {
  const info = await lstat(resolveRepoPath(repoPath, path)).catch(() => null)
  if (side === 'unstaged' && info) {
    if (!info.isDirectory()) return undefined
    // A new folder listed as one entry, which can hold any number of files.
    if (path.endsWith('/') && !(await hasOwnGitDir(repoPath, path))) return undefined
  }
  const out = await gitOk(repoPath, [
    '--literal-pathspecs', 'status', '--porcelain=v2', '-z', '--untracked-files=all', '--no-renames', '--', path
  ])
  const headOf = async (): Promise<string | null> => {
    const folder = await checkedOutFolder(repoPath, path)
    return (folder && (await readInSubmodule(folder, ['rev-parse', '--verify', 'HEAD']))?.trim()) || null
  }
  const record = out.split('\0')[0] ?? ''
  if (record.startsWith('? ')) {
    if (!record.endsWith('/') || side === 'staged') return undefined
    if (!(await declaredSubmodules(repoPath)).has(withoutSlash(path))) return { nestedRepo: true }
    return { submodule: await describeChange(repoPath, path, { old: null, new: await headOf() }) }
  }
  const kind = record[0]
  if (kind !== '1' && kind !== 'u') return undefined
  const fields = record.split(' ')
  if (fields.slice(FIELDS_BEFORE_PATH[kind]).join(' ') !== path) return undefined
  const flags = fields[2] ?? ''
  const commitAt = (mode: number, id: number): string | null => (fields[mode] === GITLINK_MODE ? fields[id]! : null)
  if (kind === 'u') {
    const [ours, theirs] = [commitAt(4, 8), commitAt(5, 9)]
    if (ours === null && theirs === null) return undefined
    return { submodule: await describeChange(repoPath, path, { old: ours, new: theirs, conflicted: true }) }
  }
  const staged = commitAt(4, 7)
  if (side === 'staged') {
    const head = commitAt(3, 6)
    if (head === null && staged === null) return undefined
    return { submodule: await describeChange(repoPath, path, { old: head, new: staged }) }
  }
  const inWorkTree = fields[5] === GITLINK_MODE
  if (staged === null) {
    if (!inWorkTree) return undefined
    if (!(await declaredSubmodules(repoPath)).has(path)) return { nestedRepo: true }
  }
  return {
    submodule: await describeChange(repoPath, path, {
      old: staged,
      new: inWorkTree ? await headOf() : null,
      modifiedContent: flags[2] === 'M',
      untrackedContent: flags[3] === 'U'
    })
  }
}

/**
 * Marks the entries that are repositories of their own. Git lists one it does not know as a new folder, or as a change
 * of type where it took the place of a file. One that `.gitmodules` names is a submodule that is not staged yet.
 */
export async function markNestedRepos(repoPath: string, entries: StatusEntry[]): Promise<StatusEntry[]> {
  const nested = new Set<StatusEntry>()
  await Promise.all(
    entries.map(async (entry) => {
      const folder = entry.untracked && entry.path.endsWith('/')
      if (entry.nestedRepo || (folder && (await hasOwnGitDir(repoPath, entry.path)))) nested.add(entry)
    })
  )
  if (nested.size === 0) return entries
  const declared = await declaredSubmodules(repoPath)
  return entries.map((entry) => {
    if (!nested.has(entry)) return entry
    const { nestedRepo: _, submodule: _flags, ...plain } = entry
    return declared.has(withoutSlash(entry.path))
      ? { ...plain, submodule: { newCommits: true, modifiedContent: false, untrackedContent: false } }
      : { ...plain, nestedRepo: true }
  })
}

const nestedRepoRefusal = (paths: string[]): string => {
  const [first = ''] = paths
  const what = paths.length === 1 ? `${first} is a Git repository of its own` : `These are Git repositories of their own: ${paths.join(', ')}`
  return `${what}, not a submodule. Staging it would record a commit id without the files or where to get them. Add it with "git submodule add", or list it in .gitignore.`
}

/**
 * Refuses to stage a repository that is no submodule. Git would only warn, and record a link nobody else can follow.
 * A new folder listed as one entry is searched for such repositories too.
 */
export async function assertNoNestedRepos(repoPath: string, chunks: string[][]): Promise<void> {
  const found: string[] = []
  for (const chunk of chunks) {
    const folders = chunk.filter((path) => path.endsWith('/'))
    if (folders.length > 0) {
      const args = ['--literal-pathspecs', 'ls-files', '--others', '--exclude-standard', '-z', '--', ...folders]
      // Files are listed by name; only a repository Git does not look into ends in a slash.
      found.push(...(await gitOk(repoPath, args)).split('\0').filter((path) => path.endsWith('/')))
    }
    const others = chunk.filter((path) => !path.endsWith('/'))
    const own = await Promise.all(others.map((path) => hasOwnGitDir(repoPath, path)))
    const repos = others.filter((_, index) => own[index])
    if (repos.length > 0) {
      const index = await gitOk(repoPath, ['--literal-pathspecs', 'ls-files', '-s', '-z', '--', ...repos])
      const links = new Set(
        index.split('\0').filter((record) => record.startsWith(`${GITLINK_MODE} `)).map((record) => record.slice(record.indexOf('\t') + 1))
      )
      found.push(...repos.filter((path) => !links.has(path)))
    }
  }
  if (found.length === 0) return
  const declared = await declaredSubmodules(repoPath)
  const unknown = found.map(withoutSlash).filter((path) => !declared.has(path))
  if (unknown.length > 0) throw new Error(nestedRepoRefusal(unknown))
}

/**
 * Of these tracked paths, the ones Discard must leave alone: submodules, and files whose place another repository took.
 * Restoring the latter would make Git delete that repository with everything in it.
 */
export async function submodulesAmong(repoPath: string, indexRecords: string[], paths: string[]): Promise<string[]> {
  const links = new Set<string>()
  for (const record of indexRecords) {
    if (record.startsWith(`${GITLINK_MODE} `)) links.add(record.slice(record.indexOf('\t') + 1))
  }
  const own = await Promise.all(paths.map((path) => hasOwnGitDir(repoPath, path)))
  return paths.filter((path, index) => links.has(path) || own[index])
}

/** The commits of both sides of a conflicted submodule, for the merge editor. */
export async function conflictedSubmodule(
  repoPath: string,
  path: string,
  ours: string | null,
  theirs: string | null
): Promise<{ ours: SubmoduleCommit | null; theirs: SubmoduleCommit | null }> {
  const { old, new: neu } = await describeChange(repoPath, path, { old: ours, new: theirs })
  return { ours: old, theirs: neu }
}
