import { win32 } from 'path'

/** Where Git for Windows installs itself: for all users, or for one user without administrator rights. */
const INSTALL_ROOTS = [
  ['ProgramW6432', 'Git'],
  ['ProgramFiles', 'Git'],
  ['ProgramFiles(x86)', 'Git'],
  ['LOCALAPPDATA', 'Programs\\Git']
] as const

/**
 * `git.exe` when PATH has it, else the full path of an installed Git for Windows, else null. A running app keeps
 * the PATH it was started with, so a Git installed since then is only found in its folder.
 */
export function findWindowsGit(env: NodeJS.ProcessEnv, exists: (path: string) => boolean): string | null {
  for (const dir of (env.PATH ?? '').split(';')) {
    // Windows allows quoted entries.
    const folder = dir.trim().replace(/^"(.*)"$/, '$1')
    if (folder && exists(win32.join(folder, 'git.exe'))) return 'git.exe'
  }
  for (const [variable, folder] of INSTALL_ROOTS) {
    const root = env[variable]
    if (!root) continue
    const candidate = win32.join(root, folder, 'cmd', 'git.exe')
    if (exists(candidate)) return candidate
  }
  return null
}
