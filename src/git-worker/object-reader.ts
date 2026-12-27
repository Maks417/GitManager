/**
 * Reads committed content through one long-lived `git cat-file --batch-command` per work tree instead of two Git
 * processes per version of a file: starting a process costs tens of milliseconds on Windows.
 *
 * A reader only lives while the repository is being read. It is started by the first request, closed after a few
 * idle seconds, and closed before any job that changes the repository or talks to a remote (`suspendReaders`):
 * those may repack objects or remove folders, and on Windows a process holds its working folder and may hold pack
 * files. Whatever the reader cannot answer (an older Git, an odd name, a process that keeps dying) is answered
 * by the one-off commands: every function here then returns null.
 */
import type { ChildProcessWithoutNullStreams } from 'child_process'
import { log } from '@shared/log'
import { redactText } from '@shared/log-redaction'
import { trackGitReader } from './git-runner'
import { GitCancelledError } from './git-cancelled'
import { getGitDirs } from './ops/shared'
import { isPathInside } from './path-utils'
import { killProcessTree } from './process-tree'
import { normalizeRepoKey } from './repo-scheduler'
import { writesClosed } from './write-tracker'

/** Long enough to look through the files of a commit, short enough not to be in the way of other programs. */
const IDLE_MS = 5000
const BATCH_COMMAND = '--batch-command'
/** Without any output for this long, the one-off commands take over. A partial clone may be downloading the object. */
const REPLY_TIMEOUT_MS = 60_000
/** A reader told to close is stopped after this long, and not waited for after twice as long. */
const CLOSE_WAIT_MS = 1000
/** A folder about to be deleted gets no new reader for this long. */
const HOLD_MS = 10_000
/** The line in front of an object, or a "missing" line repeating the name asked for. */
const MAX_HEADER_BYTES = 64 * 1024

export type ObjectReply =
  | { found: false }
  /** `content` is null when it was not asked for or is larger than allowed. */
  | { found: true; type: string; size: number; content: Buffer | null }

/** Why a reader could not answer: `died` is worth another try with a new one. */
class ReaderFailure extends Error {
  constructor(readonly died: boolean, reason: string) {
    super(reason)
  }
}

interface Request {
  command: 'info' | 'contents'
  name: string
  resolve: (reply: ObjectReply) => void
  reject: (err: Error) => void
}

interface Reader {
  repoPath: string
  /** The scheduler's key of the repository, shared by its worktrees. */
  repoKey: string
  /** Asks for an object; one with more than `maxBytes` comes without its content. */
  read: (name: string, maxBytes: number) => Promise<ObjectReply>
  /** Answer what was asked, then exit. Resolves when the process is gone, or after a short wait. */
  close: (reason: string) => Promise<void>
  /** Stop at once; what was asked fails as cancelled. */
  stop: () => void
}

let enabled = false
/** Set once Git turns out to be older than 2.36, which has no `--batch-command`. */
let unsupported = false
/** By work tree; the ones that take requests. */
const readers = new Map<string, Reader>()
/** Every one whose process has not exited, also when it was told to: until then it holds its folder. */
const living = new Set<Reader>()
/** Running jobs that no reader may live beside, by repository key. */
const suspended = new Map<string, number>()
const held = new Map<string, number>()
let idleMs = IDLE_MS
let replyTimeoutMs = REPLY_TIMEOUT_MS
let mode = BATCH_COMMAND

/**
 * Readers are used only where the scheduler closes them in time (`suspendReaders`): code that calls operations
 * directly keeps the one-off commands. The options are for tests.
 */
export function enableObjectReaders(options: { idleMs?: number; replyTimeoutMs?: number; mode?: string } = {}): void {
  enabled = true
  idleMs = options.idleMs ?? IDLE_MS
  replyTimeoutMs = options.replyTimeoutMs ?? REPLY_TIMEOUT_MS
  mode = options.mode ?? BATCH_COMMAND
}

/** Also takes back what `enableObjectReaders` found out about Git (tests). */
export async function disableObjectReaders(): Promise<void> {
  enabled = false
  unsupported = false
  await Promise.all([...living].map((reader) => reader.close('Disabled')))
}

/**
 * Names whose reply cannot be mistaken: a full object id, or a path in a commit named by its full id or HEAD. No
 * index names (`:path`): a running cat-file reads the index once and never again. A line break would end the name.
 */
const SAFE_NAME = /^(?:[0-9a-f]{40}|[0-9a-f]{64}|(?:[0-9a-f]{40}|[0-9a-f]{64}|HEAD):[^\0\r\n]+)$/i

export function isBatchName(name: string): boolean {
  return SAFE_NAME.test(name)
}

/** Closes the readers of a repository and keeps new ones from starting until `resumeReaders`. Never rejects. */
export function suspendReaders(repoKey: string): Promise<void> | null {
  suspended.set(repoKey, (suspended.get(repoKey) ?? 0) + 1)
  const open = [...living].filter((reader) => reader.repoKey === repoKey)
  if (open.length === 0) return null
  return Promise.all(open.map((reader) => reader.close('The repository is about to change'))).then(() => undefined)
}

export function resumeReaders(repoKey: string): void {
  const count = (suspended.get(repoKey) ?? 0) - 1
  if (count > 0) suspended.set(repoKey, count)
  else suspended.delete(repoKey)
}

/** `root` is about to be deleted: stop the readers in it, and those of worktrees elsewhere that read from it. */
export function holdReadersIn(root: string): void {
  held.set(root, Date.now() + HOLD_MS)
  for (const reader of [...readers.values()]) {
    if (isPathInside(root, reader.repoPath) || isPathInside(normalizeRepoKey(root), reader.repoKey)) reader.stop()
  }
}

function isHeld(repoPath: string, repoKey: string): boolean {
  for (const [root, until] of held) {
    if (Date.now() >= until) held.delete(root)
    else if (isPathInside(root, repoPath) || isPathInside(normalizeRepoKey(root), repoKey)) return true
  }
  return false
}

/** The reader of a work tree, started when there is none; null when the one-off commands have to do. */
async function readerFor(repoPath: string): Promise<Reader | null> {
  if (!enabled || unsupported) return null
  let repoKey: string
  try {
    repoKey = normalizeRepoKey((await getGitDirs(repoPath)).commonDir)
  } catch {
    // No repository any more: the one-off command says so in Git's words.
    return null
  }
  // Nothing below waits, so a job that starts now finds the reader in the list.
  if (!enabled || unsupported || writesClosed() || suspended.has(repoKey) || isHeld(repoPath, repoKey)) return null
  const running = readers.get(repoPath)
  if (running) return running
  try {
    const reader = startReader(repoPath, repoKey)
    readers.set(repoPath, reader)
    return reader
  } catch {
    return null
  }
}

/** Whether `readObject` will probably answer: callers choose the cheaper way to ask by it. */
export async function canReadObjects(repoPath: string): Promise<boolean> {
  return (await readerFor(repoPath)) !== null
}

/**
 * An object by a name `isBatchName` accepts, with its content unless it has more than `maxBytes`. Null when a one-off
 * command has to be used instead.
 */
export async function readObject(repoPath: string, name: string, maxBytes: number): Promise<ObjectReply | null> {
  if (!isBatchName(name)) return null
  for (let attempt = 0; attempt < 2; attempt++) {
    const reader = await readerFor(repoPath)
    if (!reader) return null
    try {
      return await reader.read(name, maxBytes)
    } catch (err) {
      if (!(err instanceof ReaderFailure)) throw err
      if (!err.died) return null
    }
  }
  return null
}

/** Type and size of an object, without its content; null as for `readObject`. */
export function readObjectInfo(repoPath: string, name: string): Promise<ObjectReply | null> {
  return readObject(repoPath, name, -1)
}

function startReader(repoPath: string, repoKey: string): Reader {
  const startedAt = Date.now()
  const { child, setBusy, untrack } = trackGitReader(repoPath, ['cat-file', mode], () => stop())
  log('info', 'Git object reader started', { repo: repoPath, pid: child.pid })

  const queue: Request[] = []
  let current: Request | null = null
  /** The reply to `current` so far. */
  let chunks: Buffer[] = []
  let received = 0
  let header: { type: string; size: number } | null = null
  /** Calls of `read` that have not ended: between the size and the content of an object nothing may close it. */
  let users = 0
  let answered = 0
  let closing: string | null = null
  let ended = false
  let stderr = ''
  let idleTimer: ReturnType<typeof setTimeout> | undefined
  let replyTimer: ReturnType<typeof setTimeout> | undefined
  let killTimer: ReturnType<typeof setTimeout> | undefined
  let noteGone = (): void => undefined
  const gone = new Promise<void>((resolve) => (noteGone = resolve))

  /** Out of use from here on; the process may take a moment to exit. */
  const end = (reason: string, err: Error, level: 'info' | 'warn' = 'info'): void => {
    if (ended) return
    ended = true
    clearTimeout(idleTimer)
    clearTimeout(replyTimer)
    if (readers.get(repoPath) === self) readers.delete(repoPath)
    log(level, 'Git object reader stopped', {
      repo: repoPath,
      pid: child.pid,
      reason,
      objects: answered,
      ms: Date.now() - startedAt,
      ...(stderr ? { stderr: redactText(stderr) } : {})
    })
    const waiting = current ? [current, ...queue] : [...queue]
    current = null
    queue.length = 0
    chunks = []
    for (const request of waiting) request.reject(err)
  }

  const kill = (): void => {
    // While it answers, a partial clone may be downloading through helpers; idle, it is a single process, and
    // stopping that directly frees its folder sooner than taskkill would.
    if (current) killProcessTree(child)
    else child.kill()
  }

  const fail = (reason: string, died: boolean): void => {
    if (ended) return
    kill()
    end(reason, new ReaderFailure(died, reason), 'warn')
  }

  const stop = (): void => {
    if (ended) {
      child.kill()
      return
    }
    kill()
    end('Cancelled', new GitCancelledError())
  }

  const armReplyTimer = (): void => {
    clearTimeout(replyTimer)
    replyTimer = setTimeout(() => fail('No answer', false), replyTimeoutMs)
  }

  const next = (): void => {
    if (ended || current) return
    current = queue.shift() ?? null
    setBusy(current !== null)
    if (!current) return
    chunks = []
    received = 0
    header = null
    armReplyTimer()
    child.stdin.write(`${current.command} ${current.name}\n`)
  }

  const answer = (reply: ObjectReply): void => {
    const request = current
    current = null
    chunks = []
    clearTimeout(replyTimer)
    answered++
    request?.resolve(reply)
    next()
  }

  const onOutput = (buf: Buffer): void => {
    if (ended) return
    // One question at a time, so output without one means the framing is lost.
    if (!current) return fail('Unexpected output', true)
    armReplyTimer()
    chunks.push(buf)
    received += buf.length
    if (!header) {
      const text = Buffer.concat(chunks)
      const lineEnd = text.indexOf(10)
      if (lineEnd < 0) {
        if (received > MAX_HEADER_BYTES) fail('Unreadable answer', true)
        return
      }
      const line = text.toString('utf8', 0, lineEnd)
      const rest = text.subarray(lineEnd + 1)
      const object = /^[0-9a-f]{40,64} (blob|tree|commit|tag) (\d+)$/.exec(line)
      const isInfo = current.command === 'info'
      if (!object || isInfo) {
        // "<name> missing", "<name> ambiguous", "<id> submodule": no content follows.
        if (rest.length > 0 || (!object && !/ (?:missing|ambiguous|submodule)$/.test(line))) return fail('Unreadable answer', true)
        return answer(object ? { found: true, type: object[1]!, size: Number(object[2]), content: null } : { found: false })
      }
      header = { type: object[1]!, size: Number(object[2]) }
      chunks = [rest]
      received = rest.length
    }
    // The content is followed by a line feed of its own.
    if (received <= header.size) return
    const text = chunks.length === 1 ? chunks[0]! : Buffer.concat(chunks)
    if (received !== header.size + 1 || text[header.size] !== 10) return fail('Unreadable answer', true)
    answer({ found: true, ...header, content: text.subarray(0, header.size) })
  }

  const ask = (command: Request['command'], name: string): Promise<ObjectReply> =>
    new Promise((resolve, reject) => {
      if (ended) {
        reject(new ReaderFailure(true, 'Ended'))
        return
      }
      queue.push({ command, name, resolve, reject })
      next()
    })

  const leave = (): void => {
    users--
    if (users > 0 || ended) return
    if (closing !== null) {
      finish(closing)
      return
    }
    idleTimer = setTimeout(() => finish('Idle'), idleMs)
    idleTimer.unref()
  }

  /** Nothing is being asked: Git exits by itself when its input ends. */
  const finish = (reason: string): void => {
    end(reason, new ReaderFailure(true, reason))
    child.stdin.end()
    killTimer = setTimeout(() => child.kill(), CLOSE_WAIT_MS)
    killTimer.unref()
  }

  listen(child, onOutput, (text) => {
    if (stderr.length < 2000) stderr += text.slice(0, 2000 - stderr.length)
  })
  child.stdin.on('error', () => undefined)
  const onGone = (): void => {
    untrack()
    clearTimeout(killTimer)
    living.delete(self)
    noteGone()
  }
  child.once('error', () => {
    onGone()
    end('Could not be started', new ReaderFailure(false, 'Could not be started'), 'warn')
  })
  child.once('exit', onGone)
  // Not at `exit`: the last output, and the message of an older Git, may still be on their way.
  child.once('close', (code) => {
    if (!ended && code === 129 && answered === 0) unsupported = true
    end(`Exited with code ${code}`, new ReaderFailure(!unsupported, 'Exited'), unsupported ? 'info' : 'warn')
  })

  const self: Reader = {
    repoPath,
    repoKey,
    read: async (name, maxBytes) => {
      clearTimeout(idleTimer)
      users++
      try {
        const info = await ask('info', name)
        if (!info.found || info.size > maxBytes) return info
        return await ask('contents', name)
      } finally {
        leave()
      }
    },
    close: (reason) => {
      closing ??= reason
      // A caller that comes now starts a new one, or is refused.
      if (readers.get(repoPath) === self) readers.delete(repoPath)
      if (!ended && users === 0) finish(closing)
      let timer: ReturnType<typeof setTimeout> | undefined
      return Promise.race([
        gone,
        new Promise<void>((resolve) => (timer = setTimeout(resolve, 2 * CLOSE_WAIT_MS)))
      ]).finally(() => clearTimeout(timer))
    },
    stop
  }
  living.add(self)
  idleTimer = setTimeout(() => finish('Idle'), idleMs)
  idleTimer.unref()
  return self
}

function listen(child: ChildProcessWithoutNullStreams, onOutput: (buf: Buffer) => void, onError: (text: string) => void): void {
  child.stdout.on('data', onOutput)
  child.stderr.on('data', (buf: Buffer) => onError(buf.toString('utf8')))
}
