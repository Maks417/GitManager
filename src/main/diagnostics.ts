import { app, clipboard, shell } from 'electron'
import { existsSync, mkdirSync } from 'fs'
import { homedir, release } from 'os'
import { join } from 'path'
import type { GitProbeResult, RendererErrorReport } from '@shared/ipc'
import { describeThrown, log, logThreshold, setLogSink } from '@shared/log'
import { probeGit, resolveGitBinary } from '../git-worker/git-runner'
import { buildDiagnosticsText, findProgram, type AppVersions, type GitInfo } from './diagnostics-text'
import { createLogFile, type LogFile } from './log-file'
import { createRateLimiter } from './rate-limit'

const DIAGNOSTICS_LOG_LINES = 200

let logFile: LogFile | null = null
let gitInfo: GitInfo | null = null

/** Not `app.getPath('logs')`: on macOS that is `~/Library/Logs`, outside the profile. */
function logsFolder(): string {
  return join(app.getPath('userData'), 'logs')
}

function appVersions(): AppVersions {
  return {
    app: app.getVersion(),
    packaged: app.isPackaged,
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    node: process.versions.node,
    os: `${process.platform} ${release()} ${process.arch}`,
    locale: app.getLocale()
  }
}

/** Open the log and record what goes wrong in this process and its children. Call once, before anything else. */
export function startDiagnostics(): void {
  const file = createLogFile({ dir: logsFolder() })
  logFile = file
  setLogSink('main', (entry) => file.write(entry), logThreshold(process.env.GIT_MANAGER_LOG))

  // The monitor only watches: Electron still shows its own error dialog and keeps the app running.
  process.on('uncaughtExceptionMonitor', (err) => log('error', 'Uncaught exception', describeThrown(err)))
  process.on('unhandledRejection', (reason) => log('error', 'Unhandled rejection', describeThrown(reason)))
  app.on('child-process-gone', (_event, details) => {
    const expected = details.reason === 'clean-exit' || details.reason === 'killed'
    log(expected ? 'info' : 'error', 'Child process gone', {
      type: details.type,
      reason: details.reason,
      exitCode: details.exitCode,
      name: details.name ?? details.serviceName
    })
  })
  // Not `before-quit`: that quit may still be held until Git has finished.
  app.on('will-quit', () => log('info', 'App is quitting'))
  // The locale is known only now.
  void app.whenReady().then(() => log('info', 'App started', { ...appVersions() }))
}

/** Keep the Git version found by the startup probe, and log it when it is new. */
export function recordGitProbe(probe: GitProbeResult): void {
  const binary = resolveGitBinary()
  const next: GitInfo = {
    version: probe.version,
    path: probe.available ? (findProgram(binary, process.env.PATH, existsSync) ?? binary) : null
  }
  if (gitInfo && gitInfo.version === next.version && gitInfo.path === next.path) return
  gitInfo = next
  if (probe.available) log('info', 'Git found', { ...next })
  else log('warn', 'Git not found', { program: binary })
}

export async function openLogsFolder(): Promise<void> {
  const folder = logsFolder()
  try {
    mkdirSync(folder, { recursive: true })
  } catch (err) {
    log('warn', 'The logs folder could not be created', describeThrown(err))
  }
  const failure = await shell.openPath(folder)
  if (failure) log('warn', 'The logs folder could not be opened', { folder, error: failure })
}

export async function copyDiagnostics(): Promise<void> {
  if (!gitInfo) recordGitProbe(await probeGit())
  const lines = logFile?.tail(DIAGNOSTICS_LOG_LINES) ?? []
  // Awaited, so that a failed write is not followed by "copied".
  await clipboard.writeText(buildDiagnosticsText(appVersions(), gitInfo ?? { version: null, path: null }, lines, homedir()))
}

/** A component that fails on every render, or a timer that keeps throwing, must not fill the log. */
const allowRendererReport = createRateLimiter(20, 60_000)

export function logRendererError(report: RendererErrorReport): void {
  const { allowed, skipped } = allowRendererReport()
  if (!allowed) return
  const { message, ...details } = report
  log('error', 'Error in the window', { error: message, ...details, ...(skipped > 0 ? { skippedBefore: skipped } : {}) })
}
