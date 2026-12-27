import { posix, win32 } from 'path'
import type { ExternalTool, ToolKind } from '@shared/ipc'
import { programName } from '@shared/program-name'
import { REPO_ENV_RE } from '../git-worker/git-runner'

/**
 * Editors and terminals the app can open a file or repository in: which are installed, and how each is started.
 * Everything here is pure; open-external.ts looks at the disk and starts the programs.
 */

export interface ToolHost {
  platform: NodeJS.Platform
  env: NodeJS.ProcessEnv
  home: string
  exists: (path: string) => boolean
  /** Names in a folder; empty when it cannot be read. */
  list: (folder: string) => string[]
}

/** [name, environment variable of a base folder, path below it], in the order they are offered. */
type WindowsPlace = readonly [string, string, string]

const WINDOWS_EDITORS: readonly WindowsPlace[] = [
  ['Visual Studio Code', 'LOCALAPPDATA', 'Programs\\Microsoft VS Code\\Code.exe'],
  ['Visual Studio Code', 'ProgramFiles', 'Microsoft VS Code\\Code.exe'],
  ['VS Code Insiders', 'LOCALAPPDATA', 'Programs\\Microsoft VS Code Insiders\\Code - Insiders.exe'],
  ['VS Code Insiders', 'ProgramFiles', 'Microsoft VS Code Insiders\\Code - Insiders.exe'],
  ['Cursor', 'LOCALAPPDATA', 'Programs\\cursor\\Cursor.exe'],
  ['Cursor', 'ProgramFiles', 'cursor\\Cursor.exe'],
  ['VSCodium', 'LOCALAPPDATA', 'Programs\\VSCodium\\VSCodium.exe'],
  ['VSCodium', 'ProgramFiles', 'VSCodium\\VSCodium.exe'],
  ['Zed', 'LOCALAPPDATA', 'Programs\\Zed\\Zed.exe'],
  ['Sublime Text', 'ProgramFiles', 'Sublime Text\\sublime_text.exe'],
  ['Sublime Text', 'ProgramFiles', 'Sublime Text 3\\sublime_text.exe'],
  ['Notepad++', 'ProgramFiles', 'Notepad++\\notepad++.exe'],
  ['Notepad++', 'ProgramFiles(x86)', 'Notepad++\\notepad++.exe'],
  ['Android Studio', 'ProgramFiles', 'Android\\Android Studio\\bin\\studio64.exe']
]

const WINDOWS_TERMINALS: readonly WindowsPlace[] = [
  ['Windows Terminal', 'LOCALAPPDATA', 'Microsoft\\WindowsApps\\wt.exe'],
  ['PowerShell 7', 'ProgramFiles', 'PowerShell\\7\\pwsh.exe'],
  ['PowerShell 7', 'LOCALAPPDATA', 'Microsoft\\WindowsApps\\pwsh.exe'],
  ['Windows PowerShell', 'SystemRoot', 'System32\\WindowsPowerShell\\v1.0\\powershell.exe'],
  ['Command Prompt', 'SystemRoot', 'System32\\cmd.exe'],
  ['Git Bash', 'ProgramFiles', 'Git\\git-bash.exe'],
  ['Git Bash', 'LOCALAPPDATA', 'Programs\\Git\\git-bash.exe'],
  ['WezTerm', 'ProgramFiles', 'WezTerm\\wezterm-gui.exe'],
  ['Alacritty', 'ProgramFiles', 'Alacritty\\alacritty.exe']
]

/** JetBrains IDEs sit in folders named after the product and often its version. */
const JETBRAINS_EXE = /^(idea|pycharm|webstorm|phpstorm|goland|rider|clion|rubymine|rustrover|datagrip)64\.exe$/i

const MAC_EDITORS = [
  'Visual Studio Code', 'Visual Studio Code - Insiders', 'Cursor', 'VSCodium', 'Zed', 'Sublime Text', 'Nova', 'BBEdit',
  'TextMate', 'Xcode', 'IntelliJ IDEA', 'IntelliJ IDEA CE', 'PyCharm', 'PyCharm CE', 'WebStorm', 'PhpStorm', 'GoLand',
  'Rider', 'CLion', 'RubyMine', 'RustRover', 'Android Studio'
]
const MAC_TERMINALS = ['Terminal', 'iTerm', 'Warp', 'Ghostty']

/** [name, command on PATH] */
const LINUX_EDITORS: readonly (readonly [string, string])[] = [
  ['Visual Studio Code', 'code'],
  ['VS Code Insiders', 'code-insiders'],
  ['Cursor', 'cursor'],
  ['VSCodium', 'codium'],
  ['Zed', 'zed'],
  ['Sublime Text', 'subl'],
  ['IntelliJ IDEA', 'idea'],
  ['PyCharm', 'pycharm'],
  ['WebStorm', 'webstorm'],
  ['GoLand', 'goland'],
  ['Rider', 'rider'],
  ['CLion', 'clion'],
  ['Kate', 'kate'],
  ['GNOME Text Editor', 'gnome-text-editor'],
  ['gedit', 'gedit']
]
const LINUX_TERMINALS: readonly (readonly [string, string])[] = [
  ['System terminal', 'x-terminal-emulator'],
  ['GNOME Terminal', 'gnome-terminal'],
  ['GNOME Console', 'kgx'],
  ['Konsole', 'konsole'],
  ['Xfce Terminal', 'xfce4-terminal'],
  ['Tilix', 'tilix'],
  ['kitty', 'kitty'],
  ['Alacritty', 'alacritty'],
  ['WezTerm', 'wezterm'],
  ['Ghostty', 'ghostty'],
  ['xterm', 'xterm']
]

function windowsPlaces(host: ToolHost, places: readonly WindowsPlace[]): ExternalTool[] {
  return places.flatMap(([name, variable, below]) => {
    const base = host.env[variable]
    const path = base ? win32.join(base, below) : null
    return path && host.exists(path) ? [{ name, path }] : []
  })
}

function windowsJetBrains(host: ToolHost): ExternalTool[] {
  const parents = [
    host.env.ProgramFiles && win32.join(host.env.ProgramFiles, 'JetBrains'),
    host.env.LOCALAPPDATA && win32.join(host.env.LOCALAPPDATA, 'Programs')
  ]
  return parents.flatMap((parent) =>
    parent
      ? host.list(parent).flatMap((name) => {
          const bin = win32.join(parent, name, 'bin')
          const exe = host.list(bin).find((file) => JETBRAINS_EXE.test(file))
          return exe ? [{ name, path: win32.join(bin, exe) }] : []
        })
      : []
  )
}

function macApps(host: ToolHost, names: readonly string[]): ExternalTool[] {
  const folders = ['/Applications', posix.join(host.home, 'Applications'), '/System/Applications/Utilities']
  return names.flatMap((name) =>
    folders.flatMap((folder) => {
      const path = posix.join(folder, `${name}.app`)
      return host.exists(path) ? [{ name, path }] : []
    })
  )
}

function onPath(host: ToolHost, commands: readonly (readonly [string, string])[]): ExternalTool[] {
  // A relative entry would search whatever folder the app runs in.
  const folders = (host.env.PATH ?? '').split(':').filter((folder) => posix.isAbsolute(folder))
  return commands.flatMap(([name, command]) => {
    const folder = folders.find((dir) => host.exists(posix.join(dir, command)))
    return folder ? [{ name, path: posix.join(folder, command) }] : []
  })
}

/** The installed programs the app knows, the preferred one first. */
export function detectTools(kind: ToolKind, host: ToolHost): ExternalTool[] {
  const editor = kind === 'editor'
  let found: ExternalTool[]
  if (host.platform === 'win32') {
    found = editor
      ? [...windowsPlaces(host, WINDOWS_EDITORS), ...windowsJetBrains(host)]
      : windowsPlaces(host, WINDOWS_TERMINALS)
  } else if (host.platform === 'darwin') {
    found = macApps(host, editor ? MAC_EDITORS : MAC_TERMINALS)
  } else {
    found = onPath(host, editor ? LINUX_EDITORS : LINUX_TERMINALS)
  }
  // The same program for one user and for all users: the first counts.
  return found.filter((tool, index) => found.findIndex((other) => other.name === tool.name) === index)
}

/** Why the app cannot start `path` as a program, or null. Only full paths: a bare name could be a file of the repository. */
export function programPathProblem(path: string, platform: NodeJS.Platform): string | null {
  const absolute = platform === 'win32' ? win32.isAbsolute(path) : posix.isAbsolute(path)
  if (!absolute || path.includes('\0')) return 'it is not the full path of a program'
  // Windows runs .cmd and .bat files only through the command prompt, which reads parts of a path as commands.
  if (platform === 'win32' && !/\.exe$/i.test(path)) return 'it is not an .exe file'
  return null
}

const programKey = (path: string): string => programName(path).toLowerCase()

/** Console programs by name, for those whose file cannot be read (Store apps such as PowerShell). */
const CONSOLE_PROGRAMS = new Set(['cmd', 'powershell', 'pwsh', 'bash', 'nu', 'wsl', 'vim', 'nvim'])

const PE_SUBSYSTEM_CONSOLE = 3

/**
 * Whether a Windows program needs a console window made for it. `header` is the start of its file, or null when
 * that cannot be read.
 */
export function isConsoleProgram(path: string, header: Buffer | null): boolean {
  if (header && header.length >= 0x40 && header.toString('latin1', 0, 2) === 'MZ') {
    const pe = header.readUInt32LE(0x3c)
    // Signature (4), COFF header (20), then the subsystem at 68 in the optional header.
    if (pe + 94 <= header.length && header.toString('latin1', pe, pe + 4) === 'PE\0\0') {
      return header.readUInt16LE(pe + 92) === PE_SUBSYSTEM_CONSOLE
    }
  }
  return CONSOLE_PROGRAMS.has(programKey(path))
}

/** Terminals that take the folder as an argument. Every terminal is also started in the folder. */
const TERMINAL_ARGS: Record<string, (folder: string) => string[]> = {
  // Not the path itself: Windows Terminal takes a ";" in it as the start of another command.
  wt: () => ['-d', '.'],
  'gnome-terminal': (folder) => [`--working-directory=${folder}`],
  kgx: (folder) => [`--working-directory=${folder}`],
  konsole: (folder) => ['--workdir', folder],
  'xfce4-terminal': (folder) => [`--working-directory=${folder}`],
  tilix: (folder) => [`--working-directory=${folder}`],
  kitty: (folder) => ['--directory', folder],
  alacritty: (folder) => ['--working-directory', folder],
  wezterm: (folder) => ['start', '--cwd', folder],
  'wezterm-gui': (folder) => ['start', '--cwd', folder],
  ghostty: (folder) => [`--working-directory=${folder}`]
}

export interface LaunchRequest {
  kind: ToolKind
  /** Full path of the program. */
  program: string
  /** Full path of the file or folder to open. */
  target: string
  targetIsFolder: boolean
  platform: NodeJS.Platform
  env: NodeJS.ProcessEnv
  home: string
  /** Windows: see `isConsoleProgram`. */
  consoleProgram?: boolean
}

/** What to spawn, without a shell: every argument reaches the program as it is here. */
export interface LaunchCommand {
  file: string
  args: string[]
  cwd: string
  /** `open` on macOS reports a failure with its exit code. */
  waitForExit: boolean
}

export function buildLaunch(request: LaunchRequest): LaunchCommand {
  const { kind, program, target, platform, env, home } = request
  if (platform === 'darwin' && /\.app\/?$/i.test(program)) {
    return { file: '/usr/bin/open', args: ['-a', program, target], cwd: home, waitForExit: true }
  }
  const key = programKey(program)
  const args =
    kind === 'terminal'
      ? (TERMINAL_ARGS[key]?.(target) ?? [])
      : key === 'notepad++' && request.targetIsFolder
        ? // Without it, Notepad++ opens every file in the folder.
          ['-openFoldersAsWorkspace', target]
        : [target]
  // An editor does not start in the repository, where Windows would also look for its libraries.
  const cwd = kind === 'terminal' ? target : home
  if (platform === 'win32' && request.consoleProgram) {
    // A console program started by a windowed app without a shell gets no window of its own; conhost makes one.
    const conhost = win32.join(env.SystemRoot ?? 'C:\\Windows', 'System32', 'conhost.exe')
    return { file: conhost, args: [program, ...args], cwd, waitForExit: false }
  }
  return { file: program, args, cwd, waitForExit: false }
}

/** Set by Electron, by this app or by an AppImage for itself. */
const APP_ENV_RE = /^(ELECTRON_.*|GIT_MANAGER_.*|CHROME_DESKTOP|ORIGINAL_XDG_CURRENT_DESKTOP|APPIMAGE|APPDIR|ARGV0|OWD)$/
const APPIMAGE_LISTS = ['PATH', 'LD_LIBRARY_PATH', 'XDG_DATA_DIRS', 'GSETTINGS_SCHEMA_DIR']

/** The environment for a program of the user: the app's own, without what is meant for Git or the app itself. */
export function toolEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const next = Object.fromEntries(
    Object.entries(env).filter(([name]) => {
      const upper = name.toUpperCase()
      return !APP_ENV_RE.test(upper) && !REPO_ENV_RE.test(upper)
    })
  )
  if (env.ORIGINAL_XDG_CURRENT_DESKTOP) next.XDG_CURRENT_DESKTOP = env.ORIGINAL_XDG_CURRENT_DESKTOP
  const appDir = env.APPDIR
  if (appDir) {
    for (const name of APPIMAGE_LISTS) {
      const value = next[name]
      if (value === undefined) continue
      const kept = value.split(':').filter((entry) => entry && entry !== appDir && !entry.startsWith(`${appDir}/`))
      if (kept.length > 0) next[name] = kept.join(':')
      else delete next[name]
    }
  }
  return next
}

/** Files that the system's default action runs, or may run, instead of showing. */
const RUNNABLE = new Set(
  (
    'exe com scr pif cpl msi msp msix appx appinstaller jar jnlp py pyw pyc pyz pyzw ' +
    'app command tool terminal workflow action pkg mpkg dmg scpt applescript webloc fileloc inetloc ' +
    'desktop appimage run bin deb rpm flatpakref'
  ).split(' ')
)
/** The same on Windows, where a script needs no execute permission. */
const RUNNABLE_ON_WINDOWS = new Set(
  (
    'bat cmd ps1 psm1 psd1 vbs vbe vb js jse mjs cjs ws wsf wsh wsc sct hta lnk url website scf inf reg chm hlp msc ' +
    'gadget application appref-ms settingcontent-ms library-ms search-ms searchconnector-ms ' +
    'rb rbw pl php lua tcl ahk au3 xll sh bash zsh csh ksh fish'
  ).split(' ')
)

/**
 * Whether handing the file to the system could run it. A repository's files are not to be trusted, and "open in
 * editor" must never start one. `executable` is the file's execute permission (macOS and Linux).
 */
export function mayRunWhenOpened(paths: readonly string[], executable: boolean, platform: NodeJS.Platform): boolean {
  return (
    executable ||
    paths.some((path) => {
      // Windows drops trailing dots and spaces from a name.
      const extension = /\.([^.\\/]+)$/.exec(path.replace(/[. ]+$/, ''))?.[1]?.toLowerCase()
      if (extension === undefined) return false
      return RUNNABLE.has(extension) || (platform === 'win32' && RUNNABLE_ON_WINDOWS.has(extension))
    })
  )
}
