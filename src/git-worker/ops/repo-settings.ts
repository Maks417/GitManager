/** What a repository's own settings would run, read before anything else is done with a folder the user adds. */
import { existsSync, realpathSync } from 'fs'
import { join } from 'path'
import type { RepoCommandSetting, RepoSettingsInspection } from '@shared/ipc'
import { gitOk, runGit } from '../git-runner'
import { workTreeRoot } from './repo'

/** What `git lfs install --local` writes; Git LFS itself is the user's own program. */
const LFS_FILTERS: Record<string, readonly string[]> = {
  clean: ['git-lfs clean -- %f'],
  smudge: ['git-lfs smudge -- %f', 'git-lfs smudge --skip -- %f'],
  process: ['git-lfs filter-process', 'git-lfs filter-process --skip']
}

/** Settings (`section.variable`, without the name between them) whose value is a program or brings in more settings. */
const COMMAND_SETTINGS = new Set([
  // Run when status, a diff or blame is shown.
  'filter.clean',
  'filter.smudge',
  'filter.process',
  'diff.textconv',
  'diff.command',
  'diff.external',
  'lfs.clean',
  'lfs.smudge',
  // Run on fetch, pull and push, or when a partial clone loads a missing file.
  'core.sshcommand',
  'core.gitproxy',
  'core.askpass',
  'core.alternaterefscommand',
  'credential.helper',
  'remote.uploadpack',
  'remote.receivepack',
  'remote.vcs',
  'lfs.path',
  // More settings, from a file that can say any of the above.
  'include.path',
  'includeif.path'
])

export interface ConfigEntry {
  key: string
  /** Null for a variable without a value, which Git reads as true. */
  value: string | null
}

/** Reads `git config --list -z`: `<key>\n<value>\0`, or `<key>\0` for a variable without a value. */
export function parseConfigList(out: string): ConfigEntry[] {
  return out
    .split('\0')
    .filter(Boolean)
    .map((record) => {
      const newline = record.indexOf('\n')
      return newline < 0
        ? { key: record, value: null }
        : { key: record.slice(0, newline), value: record.slice(newline + 1) }
    })
}

/** Whether Git reads the value as a yes, a no or a number, as `core.fsmonitor` allows besides a program. */
function isBooleanValue(value: string): boolean {
  return /^(|true|yes|on|false|no|off|[+-]?\d+[kmg]?)$/i.test(value.trim())
}

/**
 * Whether the setting makes Git run a program when the repository is shown or synced. Hooks are not counted, neither
 * those in `.git/hooks` nor `core.hooksPath`: they run on actions the user starts, as in any Git client, and asking
 * for every project that sets its hooks up this way (husky) would teach people to click the question away. The same
 * goes for merge drivers, editors and signing programs.
 */
export function runsCommand({ key, value }: ConfigEntry): boolean {
  const first = key.indexOf('.')
  const last = key.lastIndexOf('.')
  const section = key.slice(0, first).toLowerCase()
  const variable = key.slice(last + 1).toLowerCase()
  const name = `${section}.${variable}`
  // Without a value, or with an empty one, there is nothing to run.
  if (!value?.trim()) return false
  if (name === 'core.fsmonitor') return !isBooleanValue(value)
  // Lets a remote URL name a program to run (`ext::<command>`), which Git refuses unless told otherwise.
  if (section === 'protocol' && variable === 'allow') {
    return (first === last || key.slice(first + 1, last).toLowerCase() === 'ext') && value.trim().toLowerCase() !== 'never'
  }
  if (section === 'filter' && LFS_FILTERS[variable]?.includes(value.trim())) return false
  return COMMAND_SETTINGS.has(name)
}

/**
 * Every command here starts with this, for the folder's settings are not trusted yet. They only read Git's own
 * files: none compares the work tree with the index, which is what runs filters and the file system monitor.
 */
const UNTRUSTED = ['-c', 'core.fsmonitor=false']

async function commandSettings(dir: string, submodule: string | null): Promise<RepoCommandSetting[]> {
  // `--local` reads the repository's file alone; files it includes are not followed but reported.
  const entries = parseConfigList(await gitOk(dir, [...UNTRUSTED, 'config', '--local', '--list', '-z']))
  // With this extension each work tree has a second settings file, `config.worktree`.
  if (entries.some((e) => e.key.toLowerCase() === 'extensions.worktreeconfig')) {
    const own = await runGit({ cwd: dir, args: [...UNTRUSTED, 'config', '--worktree', '--list', '-z'] })
    // Fails when the file does not exist, and lists the first file again when the extension is off.
    const known = new Set(entries.map((e) => `${e.key}\n${e.value}`))
    if (own.code === 0) entries.push(...parseConfigList(own.stdout).filter((e) => !known.has(`${e.key}\n${e.value}`)))
  }
  return entries.filter(runsCommand).map(({ key, value }) => ({ key, value: value ?? '', submodule }))
}

/** Paths of the submodules that are checked out. `git status` runs in each of them, with their settings. */
async function checkedOutSubmodules(dir: string): Promise<string[]> {
  const index = await gitOk(dir, [...UNTRUSTED, 'ls-files', '-s', '-z'])
  return index
    .split('\0')
    .filter((record) => record.startsWith('160000 '))
    .map((record) => record.slice(record.indexOf('\t') + 1))
    .filter((path) => existsSync(join(dir, path, '.git')))
}

/** Submodules read at the same time. */
const CONCURRENCY = 6

/**
 * The settings of the repository at `requestedPath` (or the one that contains it) that run programs, before it is
 * added to the list, and the work tree's root. A repository copied from an archive or a network share brings its
 * `.git/config` along, unlike one that was cloned.
 *
 * Runs `rev-parse`, `config --list` and `ls-files -s` only.
 */
export async function inspectRepoSettings(requestedPath: string): Promise<RepoSettingsInspection> {
  const path = await workTreeRoot(requestedPath)
  // Fails with Git's own explanation when the folder belongs to another user (`safe.directory`).
  await gitOk(path, [...UNTRUSTED, 'rev-parse', '--git-dir'])
  const settings: RepoCommandSetting[] = []
  // A made-up index can name a folder that leads back to one already read.
  const seen = new Set<string>()
  const isNew = (dir: string): boolean => {
    const real = realpathSync.native(dir)
    if (seen.has(real)) return false
    seen.add(real)
    return true
  }
  let level: { dir: string; submodule: string | null }[] = [{ dir: path, submodule: null }]
  isNew(path)
  while (level.length > 0) {
    const next: typeof level = []
    for (let i = 0; i < level.length; i += CONCURRENCY) {
      const batch = level.slice(i, i + CONCURRENCY)
      const read = await Promise.all(
        batch.map(async ({ dir, submodule }) => ({
          settings: await commandSettings(dir, submodule),
          submodules: (await checkedOutSubmodules(dir)).map((sub) => ({
            dir: join(dir, sub),
            submodule: submodule === null ? sub : `${submodule}/${sub}`
          }))
        }))
      )
      for (const result of read) {
        settings.push(...result.settings)
        next.push(...result.submodules)
      }
    }
    level = next.filter(({ dir }) => isNew(dir))
  }
  return { path, settings }
}
