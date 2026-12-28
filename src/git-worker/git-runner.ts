import { spawn, type ChildProcessWithoutNullStreams } from 'child_process'
import { accessSync, constants, existsSync } from 'fs'
import { tmpdir } from 'os'
import { isAbsolute, join } from 'path'
import { StringDecoder } from 'string_decoder'
import { redactText } from '@shared/log-redaction'
import { GitCancelledError } from './git-cancelled'
import { noteGitStopped, watchGitCommand } from './git-log'
import { isPathInside } from './path-utils'
import { killProcessTree, treeSpawnOptions } from './process-tree'
import { findWindowsGit } from './windows-git'
import { isInsideWrite } from './write-tracker'
import {
  createLineSplitter,
  isProgressNoise,
  parseGitProgressLine,
  type GitProgressLine
} from './progress'

export interface GitRunOptions {
  cwd: string
  args: string[]
  env?: NodeJS.ProcessEnv
  input?: string
  timeoutMs?: number
  /** Soft cap on accumulated stdout characters; further chunks are dropped. */
  maxStdoutChars?: number
  /** Stop the command and the processes it started when aborted; the run rejects with GitCancelledError. */
  signal?: AbortSignal
  /** Stop the command after this long without any output on stdout or stderr. */
  idleTimeoutMs?: number
  /** Holds the idle timeout while the user is asked something. */
  idlePause?: IdlePause
  /** Talks to a remote and is stopped through its own Cancel: Stop for a long local action leaves it alone. */
  transfer?: boolean
  /** Git `--progress` updates. Progress lines are then left out of `stderr`, which keeps its last 64 KB. */
  onProgress?: (progress: GitProgressLine) => void
}

/** While `while` runs, silence is expected: Git waits for an answer. The idle time starts over afterwards. */
export class IdlePause {
  private waiting = 0
  /** Set by the run this belongs to. */
  onChange: () => void = () => undefined

  get active(): boolean {
    return this.waiting > 0
  }

  async while<T>(run: () => Promise<T>): Promise<T> {
    this.waiting++
    this.onChange()
    try {
      return await run()
    } finally {
      this.waiting--
      this.onChange()
    }
  }
}

export interface GitRunResult {
  stdout: string
  stderr: string
  code: number
}

export interface GitDelimitedResult {
  records: string[]
  stderr: string
  code: number
}

export interface GitProbeResult {
  available: boolean
  version: string | null
  message: string | null
}

export { GitCancelledError } from './git-cancelled'

export const GIT_NOT_FOUND_MESSAGE =
  'Git was not found on this computer. Install Git from https://git-scm.com/downloads, then try again.'

const GIT_NOT_FOUND_MESSAGE_DARWIN = `${GIT_NOT_FOUND_MESSAGE} On macOS you can also install Xcode Command Line Tools or Homebrew Git.`

/** Error text keeps the end of stderr, where Git says what failed. */
const MAX_RETAINED_STDERR = 64_000

/** How long a stopped command may take to exit before its run settles anyway. */
const STOP_WAIT_MS = 5000

interface ActiveGit {
  cwd: string
  child: ChildProcessWithoutNullStreams
  /** Runs in its own process group (macOS and Linux), so its helpers can be signalled with it. */
  tree: boolean
  startedAt: number
  /** Part of an operation that changes the repository: quitting waits for it instead of stopping it. */
  writing: boolean
  /** See `GitRunOptions.transfer`. */
  transfer?: boolean
  /** Stops the run so that it rejects with GitCancelledError, where the run supports that. */
  stop?: () => void
}

const active = new Map<number, ActiveGit>()
let nextActiveId = 1

function track(cwd: string, child: ChildProcessWithoutNullStreams, tree = false): number {
  const id = nextActiveId++
  active.set(id, { cwd, child, tree, startedAt: Date.now(), writing: isInsideWrite() })
  watchGitCommand(cwd, child)
  return id
}

/**
 * Start a Git process that answers questions for a while (see object-reader), with the environment and settings of
 * every other command. Cancelling reaches it through `stop`; as a command that runs for long it counts only while
 * it is busy.
 */
export function trackGitReader(
  cwd: string,
  args: string[],
  stop: () => void
): { child: ChildProcessWithoutNullStreams; setBusy: (busy: boolean) => void; untrack: () => void } {
  const child = spawnGit({ cwd, args }, true)
  const id = nextActiveId++
  const entry: ActiveGit = { cwd, child, tree: true, startedAt: Infinity, writing: false, stop }
  active.set(id, entry)
  return {
    child,
    setBusy: (busy) => {
      entry.startedAt = busy ? Date.now() : Infinity
    },
    untrack: () => active.delete(id)
  }
}

/** The Git found on Windows. Looked up again for every command until there is one. */
let windowsGit: string | null = null

export function resolveGitBinary(): string {
  const bundled = process.env.GIT_MANAGER_GIT_PATH?.trim()
  if (bundled) return bundled
  if (process.platform !== 'win32') return 'git'
  windowsGit ??= findWindowsGit(process.env, existsSync)
  return windowsGit ?? 'git.exe'
}

export function gitNotFoundMessage(): string {
  return process.platform === 'darwin' ? GIT_NOT_FOUND_MESSAGE_DARWIN : GIT_NOT_FOUND_MESSAGE
}

/** False only for an explicit path that cannot be executed; a bare name is looked up on PATH by spawn. */
function isExecutableFile(binary: string): boolean {
  if (!isAbsolute(binary)) return true
  try {
    accessSync(binary, constants.X_OK)
    return true
  } catch {
    return false
  }
}

function isMissingGitError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false
  const code = 'code' in err ? String((err as { code?: unknown }).code) : ''
  // ENOENT: binary missing from PATH. EFTYPE: present but not a valid executable (e.g. empty file on Windows).
  if (code === 'ENOENT' || code === 'EFTYPE') return true
  // EACCES: a configured binary that is not executable (macOS/Linux). An unreadable working folder
  // also reports EACCES, so only blame Git when the binary itself fails the check.
  if (code === 'EACCES') return !isExecutableFile(resolveGitBinary())
  const message = 'message' in err ? String((err as { message?: unknown }).message) : ''
  return /\bENOENT\b/i.test(message) || /\bEFTYPE\b/i.test(message) || /spawn .+ ENOENT/i.test(message)
}

/** Git's error text as the app may show it: hides what the log hides. */
export function redactSecrets(text: string): string {
  return redactText(text)
}

function describeDuration(ms: number): string {
  if (ms >= 60_000 && ms % 60_000 === 0) {
    const minutes = ms / 60_000
    return `${minutes} minute${minutes === 1 ? '' : 's'}`
  }
  const seconds = Math.max(1, Math.round(ms / 1000))
  return `${seconds} second${seconds === 1 ? '' : 's'}`
}

/**
 * Variables that point Git at a repository or add settings to it. Inherited when the app is started from a Git
 * hook, alias or Git-aware shell, they would send every command to that repository. Where Git finds its global
 * and system settings, and where it stops looking for a repository, is the user's choice and stays.
 */
export const REPO_ENV_RE =
  /^GIT_(DIR|WORK_TREE|IMPLICIT_WORK_TREE|INDEX_FILE|COMMON_DIR|OBJECT_DIRECTORY|ALTERNATE_OBJECT_DIRECTORIES|NAMESPACE|PREFIX|GRAFT_FILE|SHALLOW_FILE|REPLACE_REF_BASE|CONFIG|CONFIG_PARAMETERS|CONFIG_COUNT|CONFIG_KEY_\d+|CONFIG_VALUE_\d+)$/

function inheritedEnv(): NodeJS.ProcessEnv {
  // Windows finds variables whatever their case.
  return Object.fromEntries(Object.entries(process.env).filter(([name]) => !REPO_ENV_RE.test(name.toUpperCase())))
}

/**
 * Set for every command, over the repository's own settings. Paths are parsed from stdout; never let Git
 * octal-quote non-ASCII names. Commit messages are read as UTF-8, also where `i18n.logOutputEncoding` is set to a
 * legacy code page. Signatures are never shown: `log.showSignature` would mix them into parsed output and run the
 * repository's `gpg.program` for every signed commit listed.
 */
const FIXED_SETTINGS = [
  '-c', 'core.quotePath=false',
  '-c', 'i18n.logOutputEncoding=UTF-8',
  '-c', 'log.showSignature=false'
]

function spawnGit(opts: Pick<GitRunOptions, 'cwd' | 'args' | 'env'>, tree = false): ChildProcessWithoutNullStreams {
  // Node reports a missing cwd as "spawn git ENOENT", which would read as "Git is not installed".
  if (!existsSync(opts.cwd)) throw new Error(`Repository folder not found: ${opts.cwd}`)
  const git = resolveGitBinary()
  const env: NodeJS.ProcessEnv = {
    ...inheritedEnv(),
    ...opts.env,
    GIT_TERMINAL_PROMPT: '0',
    LC_ALL: 'C',
    // Background reads (status on every file change) must not take the index lock: that rewrites
    // .git/index, re-triggers the watcher, and makes the user's own git commands fail on index.lock.
    GIT_OPTIONAL_LOCKS: '0'
  }
  return spawn(git, [...FIXED_SETTINGS, ...opts.args], {
    cwd: opts.cwd,
    env,
    windowsHide: true,
    shell: false,
    ...(tree ? treeSpawnOptions() : {})
  })
}

export async function runGit(opts: GitRunOptions): Promise<GitRunResult> {
  return new Promise((resolve, reject) => {
    if (opts.signal?.aborted) {
      reject(new GitCancelledError())
      return
    }
    // Every run gets its own process group (macOS and Linux), so stopping it stops the hooks, filters and helpers
    // it started too: Stop in the "Git is still working" notice ends a commit stuck in a hook, which has
    // neither a signal nor an idle timeout.
    const tree = true
    let child: ChildProcessWithoutNullStreams
    try {
      child = spawnGit(opts, tree)
    } catch (err) {
      reject(isMissingGitError(err) ? new Error(gitNotFoundMessage()) : err)
      return
    }

    const key = track(opts.cwd, child, tree)
    const tracked = active.get(key)
    if (tracked) {
      tracked.stop = () => stop(new GitCancelledError())
      tracked.transfer = opts.transfer
    }
    // Decode across chunk boundaries so multi-byte UTF-8 characters are never split.
    const outDecoder = new StringDecoder('utf8')
    const errDecoder = new StringDecoder('utf8')

    let stdout = ''
    let stderr = ''
    const retainedStderr: string[] = []
    let settled = false
    const maxChars = opts.maxStdoutChars
    let timer: ReturnType<typeof setTimeout> | undefined
    let idleTimer: ReturnType<typeof setTimeout> | undefined

    const onAbort = (): void => stop(new GitCancelledError())

    const cleanup = (): void => {
      if (timer) clearTimeout(timer)
      if (idleTimer) clearTimeout(idleTimer)
      opts.signal?.removeEventListener('abort', onAbort)
      active.delete(key)
    }

    const stop = (error: Error): void => {
      if (settled) return
      settled = true
      cleanup()
      noteGitStopped(child, error)
      // Hooks, LFS filters and credential helpers started by Git would otherwise keep running, holding
      // files and the working folder (taskkill /T on Windows; the process group elsewhere when it has one).
      killProcessTree(child)
      // Settle once the process, and every helper holding its output pipes, has exited: until then Windows
      // keeps its files and working folder locked, and a caller cleaning up after it would fail.
      let done = false
      const finish = (): void => {
        if (done) return
        done = true
        clearTimeout(giveUp)
        reject(error)
      }
      const giveUp = setTimeout(finish, STOP_WAIT_MS)
      child.once('close', finish)
    }

    // Any output shows the command is alive; silence for idleTimeoutMs means a stalled network or a
    // prompt nobody can answer.
    const touch = (): void => {
      if (!opts.idleTimeoutMs || settled) return
      if (idleTimer) clearTimeout(idleTimer)
      if (opts.idlePause?.active) return
      const limit = opts.idleTimeoutMs
      idleTimer = setTimeout(
        () =>
          stop(
            new Error(
              `git ${opts.args[0]} stopped responding (no output for ${describeDuration(limit)}) and was stopped. Check the network connection and credentials, then try again.`
            )
          ),
        limit
      )
    }

    const progressLines = opts.onProgress
      ? createLineSplitter((line) => {
          const progress = parseGitProgressLine(line)
          if (progress) opts.onProgress?.(progress)
          else if (!isProgressNoise(line)) retainedStderr.push(line)
        })
      : null

    if (opts.timeoutMs) {
      timer = setTimeout(() => stop(new Error(`git ${opts.args[0]} timed out after ${opts.timeoutMs}ms`)), opts.timeoutMs)
    }
    if (opts.idlePause) opts.idlePause.onChange = touch
    touch()
    opts.signal?.addEventListener('abort', onAbort, { once: true })

    child.stdout.on('data', (buf: Buffer) => {
      touch()
      const chunk = outDecoder.write(buf)
      if (maxChars === undefined || stdout.length < maxChars) {
        if (maxChars !== undefined && stdout.length + chunk.length > maxChars) {
          stdout += chunk.slice(0, maxChars - stdout.length)
        } else {
          stdout += chunk
        }
      }
    })
    child.stderr.on('data', (buf: Buffer) => {
      touch()
      const chunk = errDecoder.write(buf)
      if (progressLines) progressLines.write(chunk)
      else stderr += chunk
    })

    // Git may exit before reading stdin; without a listener the EPIPE would crash the process.
    child.stdin.on('error', () => undefined)
    if (opts.input) child.stdin.end(opts.input)
    else child.stdin.end()

    child.on('error', (err) => {
      if (settled) return
      settled = true
      cleanup()
      reject(isMissingGitError(err) ? new Error(gitNotFoundMessage()) : err)
    })

    child.on('close', (code) => {
      if (settled) return
      settled = true
      cleanup()
      const tail = outDecoder.end()
      if (maxChars === undefined || stdout.length < maxChars) stdout += tail
      if (progressLines) {
        progressLines.write(errDecoder.end())
        progressLines.end()
        stderr = retainedStderr.join('\n')
        if (stderr.length > MAX_RETAINED_STDERR) stderr = stderr.slice(-MAX_RETAINED_STDERR)
      } else {
        stderr += errDecoder.end()
      }
      resolve({ stdout, stderr: redactSecrets(stderr), code: code ?? 1 })
    })
  })
}

/**
 * Stream-parse delimiter-separated stdout (e.g. git log `%x1e` records) without holding one giant string.
 * Stops the child once `maxRecords` complete records are collected, or once `stopWhen` says so.
 */
export async function runGitDelimited(
  opts: GitRunOptions & {
    delimiter: string
    maxRecords?: number
    /** Called after each record; return true to stop reading. */
    stopWhen?: (records: readonly string[]) => boolean
  }
): Promise<GitDelimitedResult> {
  return new Promise((resolve, reject) => {
    let child: ChildProcessWithoutNullStreams
    try {
      child = spawnGit(opts)
    } catch (err) {
      reject(isMissingGitError(err) ? new Error(gitNotFoundMessage()) : err)
      return
    }

    const key = track(opts.cwd, child)
    const outDecoder = new StringDecoder('utf8')
    const errDecoder = new StringDecoder('utf8')

    const records: string[] = []
    let pending = ''
    let stderr = ''
    let settled = false
    const maxRecords = opts.maxRecords

    const finish = (code: number): void => {
      if (settled) return
      settled = true
      active.delete(key)
      if (pending.trim()) records.push(pending)
      resolve({ records, stderr: redactSecrets(stderr), code })
    }

    child.stdout.on('data', (buf: Buffer) => {
      if (settled) return
      pending += outDecoder.write(buf)
      let idx = pending.indexOf(opts.delimiter)
      while (idx >= 0) {
        const piece = pending.slice(0, idx)
        pending = pending.slice(idx + opts.delimiter.length)
        if (piece.trim()) {
          records.push(piece)
          if ((maxRecords !== undefined && records.length >= maxRecords) || opts.stopWhen?.(records)) {
            // What follows is a record cut off part way: not a record.
            pending = ''
            child.kill('SIGTERM')
            finish(0)
            return
          }
        }
        idx = pending.indexOf(opts.delimiter)
      }
    })
    child.stderr.on('data', (buf: Buffer) => {
      stderr += errDecoder.write(buf)
    })
    // Git may exit, or be stopped, before reading all of stdin; without a listener the EPIPE would crash the process.
    child.stdin.on('error', () => undefined)
    if (opts.input) child.stdin.end(opts.input)
    else child.stdin.end()

    child.on('error', (err) => {
      active.delete(key)
      if (!settled) {
        settled = true
        reject(isMissingGitError(err) ? new Error(gitNotFoundMessage()) : err)
      }
    })

    child.on('close', (code) => {
      if (!settled) {
        pending += outDecoder.end()
        stderr += errDecoder.end()
      }
      finish(code ?? 1)
    })
  })
}

export interface CappedGitOutput {
  buffer: Buffer
  binary: boolean
  truncated: boolean
  ok: boolean
}

/**
 * Stream at most `maxBytes` from `git show <spec>` for diff display (Windows + macOS).
 */
export async function readGitShowCapped(cwd: string, spec: string, maxBytes: number): Promise<CappedGitOutput> {
  return streamGitCapped(cwd, ['show', '--no-ext-diff', '--no-textconv', spec], maxBytes, true)
}

/** Raw bytes of a blob (`git cat-file blob`: no textconv), up to `maxBytes`, NUL bytes included. */
export async function readGitBlobCapped(cwd: string, spec: string, maxBytes: number): Promise<CappedGitOutput> {
  return streamGitCapped(cwd, ['cat-file', 'blob', spec], maxBytes, false)
}

/** Collect at most `maxBytes` of stdout; with `stopOnBinary`, the first NUL byte ends the read. */
function streamGitCapped(
  cwd: string,
  args: string[],
  maxBytes: number,
  stopOnBinary: boolean
): Promise<CappedGitOutput> {
  return new Promise((resolve, reject) => {
    let child: ChildProcessWithoutNullStreams
    try {
      child = spawnGit({ cwd, args })
    } catch (err) {
      reject(isMissingGitError(err) ? new Error(gitNotFoundMessage()) : err)
      return
    }

    const key = track(cwd, child)

    const chunks: Buffer[] = []
    let total = 0
    let binary = false
    let truncated = false
    let settled = false

    child.stdout.on('data', (buf: Buffer) => {
      if (settled) return
      if (!binary && buf.includes(0)) binary = true
      if (total < maxBytes) {
        const take = buf.subarray(0, Math.min(buf.length, maxBytes - total))
        chunks.push(Buffer.from(take))
        total += take.length
        if (take.length < buf.length) truncated = true
      } else {
        truncated = true
      }
      if ((stopOnBinary && binary) || total >= maxBytes) {
        child.kill('SIGTERM')
      }
    })
    child.stderr.on('data', () => {
      /* ignore missing-blob stderr */
    })
    child.stdin.end()

    child.on('error', (err) => {
      active.delete(key)
      if (!settled) {
        settled = true
        if (isMissingGitError(err)) reject(new Error(gitNotFoundMessage()))
        else resolve({ buffer: Buffer.concat(chunks), binary, truncated, ok: false })
      }
    })

    child.on('close', (code) => {
      active.delete(key)
      if (!settled) {
        settled = true
        resolve({ buffer: Buffer.concat(chunks), binary, truncated, ok: (code ?? 1) === 0 || total > 0 })
      }
    })
  })
}

export async function gitOk(cwd: string, args: string[]): Promise<string> {
  const result = await runGit({ cwd, args })
  if (result.code !== 0) {
    throw new Error(redactSecrets(result.stderr || result.stdout || `git ${args[0]} failed (${result.code})`))
  }
  return result.stdout
}

export async function probeGit(): Promise<GitProbeResult> {
  try {
    const result = await runGit({ cwd: tmpdir(), args: ['--version'], timeoutMs: 10_000 })
    const versionMatch = `${result.stdout}\n${result.stderr}`.match(/git version\s+(\S+)/i)
    if (result.code === 0 && versionMatch) {
      return { available: true, version: versionMatch[1]!, message: null }
    }
  } catch {
    // Spawn failures and timeouts mean Git is not usable either.
  }
  // Includes the macOS Command Line Tools stub, which exits non-zero without a version.
  return { available: false, version: null, message: gitNotFoundMessage() }
}

export function isGitRepo(path: string): boolean {
  return existsSync(join(path, '.git'))
}

function killEntry(id: number, entry: ActiveGit): void {
  try {
    if (entry.stop) entry.stop()
    else killProcessTree(entry.child)
  } catch {
    /* ignore */
  }
  active.delete(id)
}

/**
 * Stop the Git commands in `root` that have run for at least `minAgeMs` (a commit waiting on a signing prompt
 * or a hook, a checkout stuck in an LFS download), leaving quick ones such as refreshes alone, and transfers: a
 * fetch may run beside the commit and is none of its business. Returns when
 * the oldest stopped one started, and a promise that settles once every stopped Git process has exited (its
 * helpers may still hold the output pipes), or null when none was stopped.
 */
export function stopLongGitIn(root: string, minAgeMs: number): { since: number; exited: Promise<void> } | null {
  const now = Date.now()
  let oldest: number | null = null
  const exits: Promise<void>[] = []
  for (const [id, entry] of active) {
    if (entry.transfer || !isPathInside(root, entry.cwd) || now - entry.startedAt < minAgeMs) continue
    oldest = oldest === null ? entry.startedAt : Math.min(oldest, entry.startedAt)
    const { child } = entry
    if (child.exitCode === null && child.signalCode === null) {
      exits.push(new Promise((resolve) => child.once('exit', () => resolve())))
    }
    killEntry(id, entry)
  }
  return oldest === null ? null : { since: oldest, exited: Promise.all(exits).then(() => undefined) }
}

export function cancelAllGit(): void {
  for (const [id, entry] of active) killEntry(id, entry)
}

/** Stop everything but the commands of operations that change a repository; see write-tracker. */
export function cancelGitExceptWrites(): void {
  for (const [id, entry] of active) {
    if (!entry.writing) killEntry(id, entry)
  }
}

/** Kill only git processes running in `root` or one of its subdirectories. */
export function cancelGitIn(root: string): void {
  for (const [id, entry] of active) {
    if (isPathInside(root, entry.cwd)) killEntry(id, entry)
  }
}
