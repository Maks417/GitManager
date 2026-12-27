/** Reports Git commands and failed requests to the log. Runs in the Git worker, or in main without one. */
import type { ChildProcessWithoutNullStreams } from 'child_process'
import { StringDecoder } from 'string_decoder'
import { createRepeatFilter, describeThrown, log, type LogDetails, type LogLevel } from '@shared/log'
import { gitCommandIndex, redactGitArgs, redactText } from '@shared/log-redaction'
import { GitCancelledError } from './git-cancelled'
import { createLineSplitter, isProgressNoise } from './progress'

/** Commands that take longer are logged also when they succeed. */
export const SLOW_GIT_MS = 2000
const MAX_STDERR_CHARS = 2000
const MAX_LOGGED_ARGS = 30
const MAX_ARG_CHARS = 300
const REPEAT_WINDOW_MS = 10 * 60_000

/** The runner adds these to every command; they say nothing about the one that failed. */
const STANDARD_CONFIG = /^(core\.quotepath|i18n\.logoutputencoding|log\.showsignature)=/i

/** Reads that background refreshes repeat, and where exit code 1 is an answer ("no", "nothing found"). */
const QUERY_COMMANDS = new Set([
  'cat-file',
  'check-ignore',
  'config',
  'diff',
  'diff-index',
  'for-each-ref',
  'log',
  'ls-files',
  'ls-tree',
  'merge-base',
  'rev-list',
  'rev-parse',
  'show',
  'show-ref',
  'status',
  'symbolic-ref'
])

export interface FinishedGit {
  /** Git's arguments, without the program. */
  args: string[]
  cwd: string
  code: number | null
  signal: string | null
  durationMs: number
  stderr: string
  /** Why the app stopped the command, when it did. */
  stopped: string | null
}

/** The log line of a finished command. The runner cannot know which exits its caller treats as an error. */
export function gitLogLine(
  run: FinishedGit,
  isRepeat: (key: string) => boolean
): { level: LogLevel; message: string; details: LogDetails } {
  const args = withoutStandardConfig(run.args)
  const command = args[gitCommandIndex(args)] ?? ''
  const isQuery = QUERY_COMMANDS.has(command)
  const shown = redactGitArgs(args.slice(0, MAX_LOGGED_ARGS)).map(shorten)
  if (args.length > MAX_LOGGED_ARGS) shown.push(`… ${args.length - MAX_LOGGED_ARGS} more`)
  const stderr = redactText(run.stderr).slice(0, MAX_STDERR_CHARS)
  const details: LogDetails = {
    args: shown,
    code: run.code,
    ms: Math.round(run.durationMs),
    repo: run.cwd,
    ...(run.signal ? { signal: run.signal } : {}),
    ...(run.stopped ? { stopped: run.stopped } : {}),
    ...(stderr ? { stderr } : {})
  }
  if (run.stopped) {
    return { level: run.stopped === 'Cancelled' ? 'info' : 'warn', message: 'Git command stopped', details }
  }
  // A signal without a stop: the reader had enough output, such as one page of history.
  const failed = run.code !== 0 && run.signal === null
  if (failed) {
    const isAnswer = isQuery && run.code === 1 && !stderr
    const quiet = isAnswer || (isQuery && isRepeat(`${run.cwd}\n${args.join(' ')}\n${run.code}\n${stderr}`))
    return { level: quiet ? 'debug' : 'info', message: 'Git command failed', details }
  }
  if (run.durationMs >= SLOW_GIT_MS) return { level: 'info', message: 'Git command was slow', details }
  return { level: 'debug', message: 'Git command finished', details }
}

function withoutStandardConfig(args: string[]): string[] {
  let start = 0
  while (args[start] === '-c' && STANDARD_CONFIG.test(args[start + 1] ?? '')) start += 2
  return args.slice(start)
}

function shorten(arg: string): string {
  return arg.length > MAX_ARG_CHARS ? `${arg.slice(0, MAX_ARG_CHARS)}…` : arg
}

const isRepeatedGit = createRepeatFilter(REPEAT_WINDOW_MS)
const stopReasons = new WeakMap<ChildProcessWithoutNullStreams, string>()

/** Log `child` once it ends. Call right after spawning it, before its output starts to arrive. */
export function watchGitCommand(cwd: string, child: ChildProcessWithoutNullStreams): void {
  const startedAt = performance.now()
  const decoder = new StringDecoder('utf8')
  let stderr = ''
  // Progress redraws would use up the space before the line that says what went wrong.
  const lines = createLineSplitter((line) => {
    if (stderr.length < MAX_STDERR_CHARS && !isProgressNoise(line)) stderr += stderr ? `\n${line}` : line
  })
  child.stderr.on('data', (buf: Buffer) => {
    if (stderr.length < MAX_STDERR_CHARS) lines.write(decoder.write(buf))
  })
  child.once('error', (err) => {
    log('error', 'Git could not be started', { program: child.spawnfile, repo: cwd, error: err.message })
  })
  child.once('close', (code, signal) => {
    // A command that never started has been reported above.
    if (child.pid === undefined) return
    lines.end()
    const run: FinishedGit = {
      args: child.spawnargs.slice(1),
      cwd,
      code,
      signal,
      durationMs: performance.now() - startedAt,
      stderr,
      stopped: stopReasons.get(child) ?? null
    }
    const line = gitLogLine(run, isRepeatedGit)
    log(line.level, line.message, line.details)
  })
}

/** Remember why the app stops `child`: its exit code alone would read as a failure. */
export function noteGitStopped(child: ChildProcessWithoutNullStreams, reason: Error): void {
  stopReasons.set(child, reason.message)
}

const isRepeatedRequest = createRepeatFilter(REPEAT_WINDOW_MS)

/** Log a request that failed. Its caller gets only the message, so the stack is kept here. */
export function logFailedRequest(method: string, err: unknown): void {
  const { error, stack } = describeThrown(err)
  const quiet = err instanceof GitCancelledError || isRepeatedRequest(`${method}\n${error}`)
  log(quiet ? 'debug' : 'warn', 'Git request failed', { method, error, ...(stack ? { stack } : {}) })
}
