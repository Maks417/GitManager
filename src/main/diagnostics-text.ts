import { delimiter, isAbsolute, join } from 'path'

export interface AppVersions {
  app: string
  packaged: boolean
  electron: string
  chrome: string
  node: string
  /** Platform, release and architecture. */
  os: string
  locale: string
}

export interface GitInfo {
  version: string | null
  path: string | null
}

/** What Help → Copy Diagnostics puts on the clipboard: made to be pasted into a bug report. */
export function buildDiagnosticsText(
  versions: AppVersions,
  git: GitInfo,
  logLines: readonly string[],
  home = ''
): string {
  const text = [
    `Git Manager ${versions.app}${versions.packaged ? '' : ' (development build)'}`,
    `Electron ${versions.electron}, Chrome ${versions.chrome}, Node ${versions.node}`,
    `OS: ${versions.os}`,
    `Locale: ${versions.locale}`,
    git.version ? `Git: ${git.version}${git.path ? ` (${git.path})` : ''}` : 'Git: not found',
    '',
    logLines.length > 0 ? `Last ${logLines.length} log lines:` : 'The log is empty.',
    ...logLines
  ].join('\n')
  return home ? hideHomeFolder(text, home) : text
}

const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * Replaces the user's home folder with `~`: its name is usually the account name, which a bug report does not
 * need. Covers the path as written, with forward slashes, and with the doubled backslashes of the log's JSON.
 */
export function hideHomeFolder(text: string, home: string): string {
  const trimmed = home.replace(/[\\/]+$/, '')
  // A root or a drive alone would turn every path into `~`.
  if (trimmed.length < 4) return text
  const pattern = trimmed.split(/[\\/]/).map(escapeRegExp).join(String.raw`(?:\\\\|\\|/)`)
  return text.replace(new RegExp(pattern, home.includes('\\') ? 'gi' : 'g'), '~')
}

/** The file that starting `program` runs: the program itself when it is a path, else the first match on PATH. */
export function findProgram(
  program: string,
  searchPath: string | undefined,
  exists: (path: string) => boolean
): string | null {
  if (isAbsolute(program)) return exists(program) ? program : null
  for (const dir of (searchPath ?? '').split(delimiter)) {
    // Windows allows quoted entries.
    const folder = dir.trim().replace(/^"(.*)"$/, '$1')
    if (!folder) continue
    const candidate = join(folder, program)
    if (exists(candidate)) return candidate
  }
  return null
}
