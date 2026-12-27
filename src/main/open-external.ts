import { spawn } from 'child_process'
import { accessSync, closeSync, constants, lstatSync, openSync, readdirSync, readSync, statSync, type Stats } from 'fs'
import { realpath, stat } from 'fs/promises'
import { homedir } from 'os'
import { relative } from 'path'
import { dialog, shell, type BrowserWindow, type OpenDialogOptions } from 'electron'
import type { AppPreferences, ExternalTool, ExternalTools, ToolKind } from '@shared/ipc'
import { hasGitDirSegment } from '@shared/git-dir-path'
import { describeThrown, log } from '@shared/log'
import { programName } from '@shared/program-name'
import { resolveRepoPath } from '../git-worker/ops/guards'
import { isPathInside } from '../git-worker/path-utils'
import {
  buildLaunch,
  detectTools,
  isConsoleProgram,
  mayRunWhenOpened,
  programPathProblem,
  toolEnv,
  type LaunchCommand,
  type ToolHost
} from './external-tools'
import { loadPreferences } from './storage'

const TOOLS_SETTINGS = process.platform === 'darwin' ? 'Settings → Tools' : 'Preferences → Tools'

function exists(path: string): boolean {
  try {
    statSync(path)
    return true
  } catch (err) {
    // Windows refuses to look into a Store app's launcher (wt.exe), which starts all the same.
    if (process.platform !== 'win32' || (err as NodeJS.ErrnoException).code !== 'EACCES') return false
  }
  try {
    lstatSync(path)
    return true
  } catch {
    return false
  }
}

function toolHost(): ToolHost {
  return {
    platform: process.platform,
    env: process.env,
    home: homedir(),
    exists,
    list: (folder) => {
      try {
        return readdirSync(folder)
      } catch {
        return []
      }
    }
  }
}

export function listExternalTools(): ExternalTools {
  const host = toolHost()
  return { editors: detectTools('editor', host), terminals: detectTools('terminal', host) }
}

function programProblem(path: string): string | null {
  const problem = programPathProblem(path, process.platform)
  if (problem) return problem
  if (!exists(path)) return 'it was not found'
  if (process.platform === 'win32' || /\.app\/?$/i.test(path)) return null
  try {
    accessSync(path, constants.X_OK)
    return statSync(path).isFile() ? null : 'it is not a program'
  } catch {
    return 'it is not a program'
  }
}

/** Programs the user picked in the system dialog while the app runs. */
const pickedPrograms = new Set<string>()

/** Lets the user pick a program in the system dialog; null when they cancel. */
export async function pickProgram(win: BrowserWindow | null, kind: ToolKind): Promise<ExternalTool | null> {
  const options: OpenDialogOptions = {
    title: kind === 'editor' ? 'Choose an editor' : 'Choose a terminal',
    buttonLabel: 'Choose',
    properties: ['openFile'],
    ...(process.platform === 'win32'
      ? { filters: [{ name: 'Programs', extensions: ['exe'] }], defaultPath: process.env.ProgramFiles }
      : { defaultPath: process.platform === 'darwin' ? '/Applications' : '/usr/bin' })
  }
  const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
  const path = result.canceled ? undefined : result.filePaths[0]
  if (!path) return null
  const problem = programProblem(path)
  if (problem) throw new Error(`${programName(path)} cannot be used: ${problem}.`)
  pickedPrograms.add(path)
  return { name: programName(path), path }
}

/**
 * The window can only choose a program the app found or the user picked in the system dialog, so an error in the
 * page can never make "Open in editor" start a file of a repository.
 */
export function assertToolsAllowed(partial: unknown): void {
  if (typeof partial !== 'object' || partial === null) return
  const next = partial as Partial<Record<keyof AppPreferences, unknown>>
  const saved = loadPreferences()
  const check = (kind: ToolKind, value: unknown, current: string | null): void => {
    if (typeof value !== 'string' || value === current || pickedPrograms.has(value)) return
    if (detectTools(kind, toolHost()).some((tool) => tool.path === value)) return
    throw new Error(`Choose the ${kind} in ${TOOLS_SETTINGS}.`)
  }
  check('editor', next.externalEditor, saved.externalEditor)
  check('terminal', next.externalTerminal, saved.externalTerminal)
}

/** The start of a program file, enough for its headers; null when it cannot be read. */
function readHeader(path: string): Buffer | null {
  let fd: number | null = null
  try {
    fd = openSync(path, 'r')
    const buffer = Buffer.alloc(4096)
    return buffer.subarray(0, readSync(fd, buffer, 0, buffer.length, 0))
  } catch {
    return null
  } finally {
    if (fd !== null) closeSync(fd)
  }
}

function start(command: LaunchCommand): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(command.file, command.args, {
      cwd: command.cwd,
      env: toolEnv(process.env),
      detached: true,
      stdio: 'ignore',
      shell: false
    })
    child.once('error', reject)
    if (command.waitForExit) {
      child.once('exit', (code) => (code === 0 ? resolve() : reject(new Error('the system could not open it'))))
    } else {
      child.once('spawn', resolve)
    }
    child.unref()
  })
}

async function launch(kind: ToolKind, tool: ExternalTool, target: string, targetIsFolder: boolean): Promise<void> {
  const fail = (reason: string): Error =>
    new Error(`Could not start ${tool.name} (${tool.path}): ${reason}. Choose another ${kind} in ${TOOLS_SETTINGS}.`)
  const problem = programProblem(tool.path)
  if (problem) throw fail(problem)
  try {
    await start(
      buildLaunch({
        kind,
        program: tool.path,
        target,
        targetIsFolder,
        platform: process.platform,
        env: process.env,
        home: homedir(),
        consoleProgram: process.platform === 'win32' && isConsoleProgram(tool.path, readHeader(tool.path))
      })
    )
  } catch (err) {
    log('warn', `The ${kind} could not be started`, { program: tool.path, ...describeThrown(err) })
    throw fail(err instanceof Error ? err.message : String(err))
  }
}

async function assertRepoFolder(repoPath: string): Promise<void> {
  const info = await stat(repoPath).catch(() => null)
  if (!info?.isDirectory()) throw new Error(`The repository folder ${repoPath} was not found.`)
}

const toolAt = (path: string): ExternalTool => ({ name: programName(path), path })

/** Finds a file or folder of a repository; refuses one that a link leads out of it. */
async function locate(repoPath: string, relPath: string): Promise<{ full: string; real: string; info: Stats }> {
  const full = resolveRepoPath(repoPath, relPath)
  const real = await realpath(full).catch(() => null)
  const info = real === null ? null : await stat(real).catch(() => null)
  if (real === null || !info) throw new Error(`${relPath} is not in the working tree any more.`)
  const root = await realpath(repoPath)
  // A link in the repository can lead anywhere.
  if (!isPathInside(root, real) || hasGitDirSegment(relative(root, real))) {
    throw new Error(`${relPath} is a link to a place outside the repository's files.`)
  }
  return { full, real, info }
}

/** Opens a saved repository, or with `relPath` a file in it. The caller has checked that the repository is known. */
export async function openInEditor(repoPath: string, relPath: string | null): Promise<void> {
  await assertRepoFolder(repoPath)
  const editor = loadPreferences().externalEditor
  if (relPath === null) {
    if (!editor) throw new Error(`No editor is chosen yet. Choose one in ${TOOLS_SETTINGS}.`)
    return launch('editor', toolAt(editor), repoPath, true)
  }

  const { full, real, info } = await locate(repoPath, relPath)
  if (editor) return launch('editor', toolAt(editor), full, info.isDirectory())

  if (info.isDirectory()) throw new Error(`${relPath} is a folder. To open it, choose an editor in ${TOOLS_SETTINGS}.`)
  const executable = process.platform !== 'win32' && (info.mode & 0o111) !== 0
  if (mayRunWhenOpened([full, real], executable, process.platform)) {
    throw new Error(`${relPath} was not opened: the system might run it. Choose an editor in ${TOOLS_SETTINGS}.`)
  }
  const failure = await shell.openPath(full)
  if (failure) throw new Error(`Could not open ${relPath} with the default program: ${failure}`)
}

/** Opens a terminal in a saved repository, or with `relPath` in a folder in it: the chosen one, else the first the app finds. */
export async function openInTerminal(repoPath: string, relPath: string | null = null): Promise<void> {
  await assertRepoFolder(repoPath)
  const target = relPath === null ? null : await locate(repoPath, relPath)
  if (target && !target.info.isDirectory()) throw new Error(`${relPath} is not a folder.`)
  const chosen = loadPreferences().externalTerminal
  const tool = chosen ? toolAt(chosen) : detectTools('terminal', toolHost())[0]
  if (!tool) throw new Error(`No terminal was found. Choose one in ${TOOLS_SETTINGS}.`)
  await launch('terminal', tool, target?.full ?? repoPath, true)
}
