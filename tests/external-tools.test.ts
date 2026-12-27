import { describe, expect, it } from 'vitest'
import {
  buildLaunch,
  detectTools,
  isConsoleProgram,
  mayRunWhenOpened,
  programPathProblem,
  toolEnv,
  type LaunchRequest,
  type ToolHost
} from '../src/main/external-tools'
import { programName } from '../src/shared/program-name'

const WIN_ENV = {
  LOCALAPPDATA: 'C:\\Users\\Zoë\\AppData\\Local',
  ProgramFiles: 'C:\\Program Files',
  'ProgramFiles(x86)': 'C:\\Program Files (x86)',
  SystemRoot: 'C:\\Windows'
}

function host(platform: NodeJS.Platform, env: NodeJS.ProcessEnv, files: string[], folders: Record<string, string[]> = {}): ToolHost {
  return { platform, env, home: '/home/zoë', exists: (path) => files.includes(path), list: (folder) => folders[folder] ?? [] }
}

describe('detectTools', () => {
  it('finds installed Windows programs, once each', () => {
    const user = 'C:\\Users\\Zoë\\AppData\\Local\\Programs\\Microsoft VS Code\\Code.exe'
    const windows = host('win32', WIN_ENV, [
      user,
      'C:\\Program Files\\Microsoft VS Code\\Code.exe',
      'C:\\Program Files (x86)\\Notepad++\\notepad++.exe',
      'C:\\Windows\\System32\\cmd.exe',
      'C:\\Users\\Zoë\\AppData\\Local\\Microsoft\\WindowsApps\\wt.exe'
    ], {
      'C:\\Program Files\\JetBrains': ['ETW Host', 'RustRover 2025.1.3'],
      'C:\\Program Files\\JetBrains\\RustRover 2025.1.3\\bin': ['idea.properties', 'rustrover64.exe']
    })
    expect(detectTools('editor', windows)).toEqual([
      { name: 'Visual Studio Code', path: user },
      { name: 'Notepad++', path: 'C:\\Program Files (x86)\\Notepad++\\notepad++.exe' },
      { name: 'RustRover 2025.1.3', path: 'C:\\Program Files\\JetBrains\\RustRover 2025.1.3\\bin\\rustrover64.exe' }
    ])
    expect(detectTools('terminal', windows).map((tool) => tool.name)).toEqual(['Windows Terminal', 'Command Prompt'])
  })

  it('finds macOS apps for everyone and for one user', () => {
    const mac = host('darwin', {}, [
      '/Applications/iTerm.app', '/System/Applications/Utilities/Terminal.app', '/home/zoë/Applications/Zed.app'
    ])
    expect(detectTools('terminal', mac).map((tool) => tool.name)).toEqual(['Terminal', 'iTerm'])
    expect(detectTools('editor', mac)).toEqual([{ name: 'Zed', path: '/home/zoë/Applications/Zed.app' }])
  })

  it('searches only full paths of PATH on Linux', () => {
    const linux = host('linux', { PATH: '.:bin::/usr/bin:/snap/bin' }, ['code', 'bin/kate', '/usr/bin/konsole', '/snap/bin/code'])
    expect(detectTools('editor', linux)).toEqual([{ name: 'Visual Studio Code', path: '/snap/bin/code' }])
    expect(detectTools('terminal', linux)).toEqual([{ name: 'Konsole', path: '/usr/bin/konsole' }])
    expect(detectTools('editor', host('linux', {}, []))).toEqual([])
  })
})

describe('buildLaunch', () => {
  const windows = (request: Partial<LaunchRequest>): LaunchRequest => ({
    kind: 'editor', program: 'C:\\Program Files\\Microsoft VS Code\\Code.exe', target: 'C:\\r', targetIsFolder: true,
    platform: 'win32', env: WIN_ENV, home: 'C:\\Users\\Zoë', ...request
  })
  const unix = (request: Partial<LaunchRequest>): LaunchRequest => ({
    kind: 'terminal', program: '/usr/bin/konsole', target: '/r', targetIsFolder: true,
    platform: 'linux', env: {}, home: '/home/zoë', ...request
  })

  it.each(['C:\\My repos\\a file.ts', "C:\\it's & <that>\\100% ^x;y.ts", 'C:\\проект\\naïve 文件.ts'])('hands %s to the editor as one argument', (target) => {
    expect(buildLaunch(windows({ target, targetIsFolder: false }))).toEqual({
      file: 'C:\\Program Files\\Microsoft VS Code\\Code.exe', args: [target], cwd: 'C:\\Users\\Zoë', waitForExit: false
    })
  })

  it('opens a folder in Notepad++ as a workspace', () => {
    const program = 'C:\\Program Files\\Notepad++\\notepad++.exe'
    expect(buildLaunch(windows({ program })).args).toEqual(['-openFoldersAsWorkspace', 'C:\\r'])
    expect(buildLaunch(windows({ program, target: 'C:\\r\\a.txt', targetIsFolder: false })).args).toEqual(['C:\\r\\a.txt'])
  })

  it('starts Windows terminals in the folder, console programs through conhost', () => {
    const target = 'C:\\a;b (c)'
    expect(buildLaunch(windows({ kind: 'terminal', program: 'C:\\x\\wt.exe', target }))).toEqual({
      file: 'C:\\x\\wt.exe', args: ['-d', '.'], cwd: target, waitForExit: false
    })
    const pwsh = 'C:\\Program Files\\PowerShell\\7\\pwsh.exe'
    expect(buildLaunch(windows({ kind: 'terminal', program: pwsh, target, consoleProgram: true }))).toEqual({
      file: 'C:\\Windows\\System32\\conhost.exe', args: [pwsh], cwd: target, waitForExit: false
    })
    expect(buildLaunch(windows({ kind: 'terminal', program: 'C:\\Program Files\\Git\\git-bash.exe', target }))).toMatchObject({
      args: [], cwd: target
    })
  })

  it('opens macOS apps with open, and other programs directly', () => {
    const target = '/Users/zoë/it\'s "mine"'
    expect(buildLaunch(unix({ platform: 'darwin', program: '/Applications/iTerm.app', target }))).toEqual({
      file: '/usr/bin/open', args: ['-a', '/Applications/iTerm.app', target], cwd: '/home/zoë', waitForExit: true
    })
    expect(buildLaunch(unix({ platform: 'darwin', kind: 'editor', program: '/opt/homebrew/bin/code', target }))).toMatchObject({
      file: '/opt/homebrew/bin/code', args: [target]
    })
  })

  it('names the folder the way each Linux terminal takes it', () => {
    const target = '/srv/my "repo" é'
    const args = (name: string): string[] => buildLaunch(unix({ program: `/usr/bin/${name}`, target })).args
    expect(args('gnome-terminal')).toEqual([`--working-directory=${target}`])
    expect(args('konsole')).toEqual(['--workdir', target])
    expect(args('wezterm')).toEqual(['start', '--cwd', target])
    expect(args('some-terminal')).toEqual([])
    expect(buildLaunch(unix({ program: '/usr/bin/some-terminal', target })).cwd).toBe(target)
  })
})

describe('programPathProblem', () => {
  it('takes only full paths, and on Windows only .exe files', () => {
    expect(programPathProblem('C:\\Tools\\My Editor.EXE', 'win32')).toBeNull()
    for (const path of ['code', '.\\code.exe', 'C:\\x\\code.cmd', 'C:\\x\\run.bat', 'C:\\x\\code']) {
      expect(programPathProblem(path, 'win32'), path).not.toBeNull()
    }
    expect(programPathProblem('/usr/bin/code', 'linux')).toBeNull()
    expect(programPathProblem('code', 'linux')).not.toBeNull()
  })
})

describe('isConsoleProgram', () => {
  const header = (subsystem: number): Buffer => {
    const buffer = Buffer.alloc(512)
    buffer.write('MZ', 0, 'latin1')
    buffer.writeUInt32LE(0x80, 0x3c)
    buffer.write('PE\0\0', 0x80, 'latin1')
    buffer.writeUInt16LE(subsystem, 0x80 + 92)
    return buffer
  }

  it('reads the subsystem of the file', () => {
    expect(isConsoleProgram('C:\\x\\nu.exe', header(3))).toBe(true)
    expect(isConsoleProgram('C:\\x\\cmd.exe', header(2))).toBe(false)
  })

  it('goes by the name when the file says nothing', () => {
    expect(isConsoleProgram('C:\\x\\pwsh.exe', null)).toBe(true)
    expect(isConsoleProgram('C:\\x\\wt.exe', null)).toBe(false)
    expect(isConsoleProgram('C:\\x\\wt.exe', header(3).subarray(0, 0x90))).toBe(false)
  })

  it.runIf(process.platform === 'win32')('is right about real programs', async () => {
    const { readFileSync } = await import('fs')
    const real = (path: string): boolean => isConsoleProgram('x', readFileSync(path).subarray(0, 4096))
    expect(real(`${process.env.SystemRoot}\\System32\\cmd.exe`)).toBe(true)
    expect(real(`${process.env.SystemRoot}\\explorer.exe`)).toBe(false)
  })
})

describe('toolEnv', () => {
  it('leaves out what is meant for Git, Electron or the app', () => {
    expect(
      toolEnv({
        Path: 'C:\\bin', GIT_DIR: 'x', Git_Index_File: 'x', GIT_CONFIG_COUNT: '1', GIT_SSH_COMMAND: 'ssh -v',
        ELECTRON_RUN_AS_NODE: '1', GIT_MANAGER_LOG: 'debug', GIT_MANAGER_GIT_PATH: 'x'
      })
    ).toEqual({ Path: 'C:\\bin', GIT_SSH_COMMAND: 'ssh -v' })
  })

  it('takes an AppImage out of the search paths', () => {
    const APPDIR = '/tmp/.mount_x'
    expect(
      toolEnv({
        APPDIR, APPIMAGE: '/a.AppImage', PATH: `${APPDIR}:${APPDIR}/usr/sbin:/usr/bin`, LD_LIBRARY_PATH: `${APPDIR}/usr/lib:`,
        ORIGINAL_XDG_CURRENT_DESKTOP: 'KDE', XDG_CURRENT_DESKTOP: 'Unity'
      })
    ).toEqual({ PATH: '/usr/bin', XDG_CURRENT_DESKTOP: 'KDE' })
  })
})

describe('mayRunWhenOpened', () => {
  it('holds back programs and scripts', () => {
    for (const path of ['a.EXE', 'run.bat', 'x.js', 'evil.exe. ', 'readme.txt.lnk']) {
      expect(mayRunWhenOpened([path], false, 'win32'), path).toBe(true)
    }
    for (const path of ['Tool.app', 'x.command', 'x.desktop']) expect(mayRunWhenOpened([path], false, 'linux'), path).toBe(true)
    expect(mayRunWhenOpened(['build'], true, 'darwin')).toBe(true)
    expect(mayRunWhenOpened(['notes.txt', '/elsewhere/evil.exe'], false, 'win32')).toBe(true)
  })

  it('lets documents and source files through', () => {
    for (const path of ['README', 'a.ts', '.gitignore', 'folder.exe\\a.txt', 'a.md']) {
      expect(mayRunWhenOpened([path], false, 'win32'), path).toBe(false)
    }
    expect(mayRunWhenOpened(['index.js'], false, 'linux')).toBe(false)
  })
})

describe('programName', () => {
  it('is the file name without .exe or .app', () => {
    expect(programName('C:\\Program Files\\Notepad++\\notepad++.exe')).toBe('notepad++')
    expect(programName('/Applications/Visual Studio Code.app/')).toBe('Visual Studio Code')
    expect(programName('/usr/bin/code')).toBe('code')
  })
})
