import { EventEmitter } from 'events'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LogEntry } from '../src/shared/log'

const methods = vi.hoisted(() => ({
  throwNow: () => {
    throw new Error('sync boom')
  },
  hang: () => new Promise(() => undefined),
  fine: () => 'ok'
}))
vi.mock('../src/git-worker/method-registry', () => ({
  GIT_METHODS: methods,
  CANCELLABLE_GIT_METHODS: [],
  getGitMethod: (name: keyof typeof methods) => methods[name]
}))

const electron = vi.hoisted(() => ({ fork: null as null | (() => unknown) }))
vi.mock('electron', () => ({
  app: { getAppPath: () => process.cwd() },
  utilityProcess: { fork: () => electron.fork?.() }
}))
vi.mock('fs', async (original) => ({ ...(await original<typeof import('fs')>()), existsSync: () => true }))

type Message = { type?: string; id?: number; ok?: boolean; result?: unknown; error?: string; entry?: LogEntry }

describe('the worker entry', () => {
  const port = Object.assign(new EventEmitter(), { sent: [] as Message[], postMessage: (m: Message) => void port.sent.push(m) })
  const events = ['uncaughtException', 'unhandledRejection', 'exit'] as const
  const before = events.map((event) => process.listeners(event as 'exit'))
  const reply = (id: number): Promise<Message> =>
    vi.waitFor(() => {
      const message = port.sent.find((m) => m.id === id)
      if (!message) throw new Error('no reply yet')
      return message
    })

  beforeAll(async () => {
    Object.assign(process, { parentPort: port })
    await import('../src/git-worker/utility-entry')
  })
  afterAll(async () => {
    Reflect.deleteProperty(process, 'parentPort')
    events.forEach((event, i) => {
      for (const listener of process.listeners(event as 'exit')) {
        if (!before[i]!.includes(listener)) process.removeListener(event, listener)
      }
    })
    const { setLogSink } = await import('../src/shared/log')
    setLogSink('main', null)
  })

  it('answers a request that throws, logs it, and takes the next one', async () => {
    port.emit('message', { data: { id: 1, method: 'throwNow', args: [] } })
    expect(await reply(1)).toMatchObject({ ok: false, error: 'sync boom' })
    expect(port.sent.find((m) => m.type === 'log')?.entry).toMatchObject({
      level: 'warn',
      source: 'worker',
      message: 'Git request failed',
      details: { method: 'throwNow', error: 'sync boom' }
    })
    port.emit('message', { data: { id: 2, method: 'fine', args: [] } })
    expect(await reply(2)).toMatchObject({ ok: true, result: 'ok' })
  })
})

it('an exception from a later callback fails only the request it came from', async () => {
  const { failCurrentRequest, guardRequest } = await import('../src/git-worker/request-guard')
  const other = guardRequest(() => new Promise((resolve) => setTimeout(() => resolve('done'), 30)))
  const broken = guardRequest(
    () => new Promise(() => setTimeout(() => expect(failCurrentRequest(new Error('late boom'))).toBe(true), 5))
  )
  await expect(broken).rejects.toThrow('late boom')
  await expect(other).resolves.toBe('done')
  expect(failCurrentRequest(new Error('nobody'))).toBe(false)
})

describe('the client in main', () => {
  class FakeWorker extends EventEmitter {
    pid = 42
    postMessage = vi.fn()
    kill = vi.fn()
  }
  const entries: LogEntry[] = []
  let forked: FakeWorker[]

  beforeEach(async () => {
    vi.resetModules()
    entries.length = 0
    forked = []
    electron.fork = () => {
      const worker = new FakeWorker()
      forked.push(worker)
      return worker
    }
    const { setLogSink } = await import('../src/shared/log')
    setLogSink('main', (entry) => entries.push(entry))
  })
  afterEach(() => {
    electron.fork = null
  })

  it('logs the life of the worker and passes on its entries', async () => {
    const client = await import('../src/git-worker/client')
    client.startGitWorker()
    forked[0]!.emit('message', { type: 'ready' })
    const entry: LogEntry = { time: 't', level: 'warn', source: 'worker', message: 'from the worker' }
    forked[0]!.emit('message', { type: 'log', entry })
    forked[0]!.emit('exit', 3)
    client.startGitWorker()
    expect(entries.map((e) => [e.source, e.level, e.message])).toEqual([
      ['main', 'info', 'Git worker started'],
      ['main', 'info', 'Git worker ready'],
      ['worker', 'warn', 'from the worker'],
      ['main', 'error', 'Git worker crashed'],
      ['main', 'info', 'Git worker restarted']
    ])
    expect(entries[3]!.details).toEqual({ code: 3, pendingRequests: 0 })
  })

  it('logs the switch to the main process when the worker cannot start', async () => {
    electron.fork = () => {
      throw new Error('no fork')
    }
    const client = await import('../src/git-worker/client')
    client.startGitWorker()
    expect(entries).toMatchObject([
      { level: 'error', message: 'Git now runs in the main process', details: { error: 'no fork' } }
    ])
  })
})
