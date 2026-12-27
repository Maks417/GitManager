/** The local channel the askpass scripts use to reach the app. One per operation, with a secret of its own. */
import { execFile } from 'child_process'
import { randomBytes, timingSafeEqual } from 'crypto'
import { closeSync, constants, openSync, rmSync, writeSync } from 'fs'
import { mkdtemp } from 'fs/promises'
import { createServer, Socket, type AddressInfo } from 'net'
import { tmpdir } from 'os'
import { join } from 'path'
import { promisify } from 'util'
import type { AskpassSource } from './classify'
import { CHANNEL_VAR, PID_VAR, REQUEST_FIELDS, SECRET_VAR } from './scripts'

export interface AskpassRequest {
  source: AskpassSource
  /** Working folder of the program that asks: a submodule's, when Git fetches in one. */
  folder: string
  /** The question, exactly as asked. */
  prompt: string
}

/** Answers with one line, or null to make the script fail, which Git and SSH take as "no answer". */
export type AskpassHandler = (request: AskpassRequest) => Promise<string | null>

export interface AskpassChannel {
  /** For the environment of the Git command: the only place the secret goes. */
  env: Record<string, string>
  close: () => void
}

const MAX_REQUEST_BYTES = 16 * 1024
/** A script sends its request at once; whatever connects and then says nothing is dropped. */
const REQUEST_TIMEOUT_MS = 10_000
/** Scripts asking at the same time: one per remote or submodule fetched in parallel. */
const MAX_OPEN = 16

/** The request in `data`, `null` if it is not a valid one, or undefined while it is incomplete. */
export function parseRequest(data: Buffer, secret: string): AskpassRequest | null | undefined {
  if (data.length > MAX_REQUEST_BYTES) return null
  const fields: Buffer[] = []
  let start = 0
  while (fields.length < REQUEST_FIELDS) {
    const end = data.indexOf(0, start)
    if (end < 0) break
    fields.push(data.subarray(start, end))
    start = end + 1
    // Checked as soon as it is there: nothing else a stranger sends is looked at.
    if (fields.length === 1) {
      const expected = Buffer.from(secret)
      if (fields[0]!.length !== expected.length || !timingSafeEqual(fields[0]!, expected)) return null
    }
  }
  if (fields.length < REQUEST_FIELDS) return undefined
  const [, source, folder, prompt] = fields.map((field) => field.toString('utf8'))
  if (start !== data.length || (source !== 'git' && source !== 'ssh')) return null
  return { source, folder: folder!, prompt: prompt! }
}

/** Reads one request from `socket`; null when it is invalid, too long, late or cut off. */
function readRequest(socket: Socket, secret: string): Promise<AskpassRequest | null> {
  return new Promise((resolve) => {
    let data = Buffer.alloc(0)
    const finish = (request: AskpassRequest | null): void => {
      clearTimeout(timer)
      socket.off('data', onData)
      resolve(request)
    }
    const onData = (chunk: Buffer): void => {
      data = Buffer.concat([data, chunk])
      const request = parseRequest(data, secret)
      if (request !== undefined) finish(request)
    }
    const timer = setTimeout(() => finish(null), REQUEST_TIMEOUT_MS)
    socket.on('data', onData)
    socket.once('error', () => finish(null))
    socket.once('close', () => finish(null))
  })
}

/** The answer as the script reads it, or null when it cannot be one line. */
function answerLine(answer: string | null): Buffer | null {
  return answer === null || /[\0\r\n]/.test(answer) ? null : Buffer.from(`${answer}\n`)
}

/** Windows: a port of the loopback interface, which only a process that knows the secret can use. */
async function openPort(secret: string, handle: AskpassHandler): Promise<{ address: string; close: () => void }> {
  const sockets = new Set<Socket>()
  const server = createServer((socket) => {
    sockets.add(socket)
    socket.on('close', () => sockets.delete(socket))
    // The script is gone, for example because the operation was cancelled.
    socket.on('error', () => undefined)
    void (async () => {
      const request = await readRequest(socket, secret)
      const line = request && answerLine(await handle(request).catch(() => null))
      if (!line) {
        socket.destroy()
        return
      }
      socket.end(line, () => line.fill(0))
    })()
  })
  server.maxConnections = MAX_OPEN
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  return {
    address: String((server.address() as AddressInfo).port),
    close: () => {
      server.close()
      for (const socket of sockets) socket.destroy()
    }
  }
}

/** Opens a pipe for writing without waiting for a reader; retried while the script has not opened its end yet. */
async function writePipe(path: string, line: Buffer | null): Promise<void> {
  for (let attempt = 0; attempt < 100; attempt++) {
    try {
      const fd = openSync(path, constants.O_WRONLY | constants.O_NONBLOCK)
      try {
        if (line) writeSync(fd, line)
      } finally {
        line?.fill(0)
        closeSync(fd)
      }
      return
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENXIO') return
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
  }
}

/** Reads from a named pipe. Opened for writing too, so it neither waits for a writer nor ends when one leaves. */
function readPipe(path: string): Socket {
  return new Socket({ fd: openSync(path, constants.O_RDWR | constants.O_NONBLOCK), readable: true, writable: false })
}

/**
 * macOS and Linux: named pipes in a folder only this user can open. A script announces itself in `requests` with its
 * process id, and brings a pair of pipes for its question and the answer. Nothing is written to the disk.
 */
async function openPipes(secret: string, handle: AskpassHandler): Promise<{ address: string; close: () => void }> {
  const dir = await mkdtemp(join(tmpdir(), 'git-manager-ask-'))
  const remove = (): void => rmSync(dir, { recursive: true, force: true })
  try {
    await promisify(execFile)('mkfifo', ['-m', '600', join(dir, 'requests')])
    const requests = readPipe(join(dir, 'requests'))
    const open = new Set<Socket>()
    const answer = async (id: string): Promise<void> => {
      const question = readPipe(join(dir, `${id}.q`))
      open.add(question)
      const request = await readRequest(question, secret)
      question.destroy()
      open.delete(question)
      const line = request && answerLine(await handle(request).catch(() => null))
      await writePipe(join(dir, `${id}.a`), line)
    }
    let pending = ''
    requests.on('data', (chunk: Buffer) => {
      const lines = (pending + chunk.toString('latin1')).split('\n')
      pending = lines.pop()!.slice(-20)
      for (const id of lines) {
        if (/^\d{1,10}$/.test(id) && open.size < MAX_OPEN) void answer(id).catch(() => undefined)
      }
    })
    requests.on('error', () => undefined)
    return {
      address: dir,
      close: () => {
        requests.destroy()
        for (const question of open) question.destroy()
        remove()
      }
    }
  } catch (err) {
    remove()
    throw err
  }
}

export async function openAskpassChannel(
  handle: AskpassHandler,
  platform: NodeJS.Platform = process.platform
): Promise<AskpassChannel> {
  const secret = randomBytes(32).toString('hex')
  const { address, close } = await (platform === 'win32' ? openPort : openPipes)(secret, handle)
  return {
    env: { [CHANNEL_VAR]: address, [SECRET_VAR]: secret, [PID_VAR]: String(process.pid) },
    close
  }
}
