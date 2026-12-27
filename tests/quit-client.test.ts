import { EventEmitter } from 'events'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'

type Sent = { id: number; method: string }

/** A stand-in for the utility process that answers only when told to. */
class FakeWorker extends EventEmitter {
  sent: Sent[] = []
  kill = vi.fn(() => {
    this.emit('exit', 0)
    return true
  })
  postMessage(message: Sent): void {
    this.sent.push(message)
  }
  reply(method: string, result?: unknown): void {
    const request = this.sent.find((message) => message.method === method)
    this.emit('message', { id: request?.id, ok: true, result })
  }
}

const fake = vi.hoisted(() => ({ appPath: '', fork: vi.fn() }))
vi.mock('electron', () => ({
  app: { getAppPath: () => fake.appPath },
  utilityProcess: { fork: fake.fork }
}))

fake.appPath = mkdtempSync(join(tmpdir(), 'gm-quit-client-'))
mkdirSync(join(fake.appPath, 'out', 'main'), { recursive: true })
writeFileSync(join(fake.appPath, 'out', 'main', 'git-utility.js'), '')
afterAll(() => rmSync(fake.appPath, { recursive: true, force: true }))

describe('quitting with the git worker', () => {
  let worker: FakeWorker
  beforeEach(() => {
    vi.resetModules()
    worker = new FakeWorker()
    fake.fork.mockReset().mockImplementation(() => worker)
  })

  it('does not start a worker that is not running', async () => {
    const client = await import('../src/git-worker/client')
    expect(client.mayBeWriting()).toBe(false)
    expect(await client.closeGitForQuit()).toEqual([])
    await client.waitForGitWrites()
    expect(fake.fork).not.toHaveBeenCalled()
  })

  it('tells changes from reads by the requests without a reply', async () => {
    const client = await import('../src/git-worker/client')
    client.startGitWorker()
    worker.emit('message', { type: 'ready' })
    void client.getStatus('C:/repo')
    await vi.waitFor(() => expect(worker.sent).toHaveLength(1))
    expect(client.mayBeWriting()).toBe(false)
    const checkout = client.checkoutRef('C:/repo', 'main')
    await vi.waitFor(() => expect(worker.sent).toHaveLength(2))
    expect(client.mayBeWriting()).toBe(true)
    worker.reply('checkoutRef')
    await checkout
    expect(client.mayBeWriting()).toBe(false)
  })

  it('waits for the worker, refuses new changes, and gives up when it exits', async () => {
    const client = await import('../src/git-worker/client')
    client.startGitWorker()
    worker.emit('message', { type: 'ready' })
    const checkout = client.checkoutRef('C:/repo', 'main')
    const checkoutFailed = expect(checkout).rejects.toThrow('Git worker exited')
    const closing = client.closeGitForQuit()
    await vi.waitFor(() => expect(worker.sent.map((m) => m.method)).toContain('closeGitForQuit'))
    worker.reply('closeGitForQuit', ['checkoutRef'])
    expect(await closing).toEqual(['checkoutRef'])

    await expect(client.checkoutRef('C:/repo', 'other')).rejects.toThrow('Git Manager is closing.')
    expect(await client.runRemoteOp('fetchRemote', 'C:/repo', () => undefined).promise).toEqual({ outcome: 'cancelled' })

    const waiting = client.waitForGitWrites()
    await vi.waitFor(() => expect(worker.sent.map((m) => m.method)).toContain('waitForGitWrites'))
    const waitFailed = expect(waiting).rejects.toThrow('Git worker exited')
    worker.emit('exit', 1)
    await Promise.all([checkoutFailed, waitFailed])
  })

  it('stops a worker that has not started yet', async () => {
    const client = await import('../src/git-worker/client')
    client.startGitWorker()
    const checkout = client.checkoutRef('C:/repo', 'main')
    const refused = expect(checkout).rejects.toThrow('Git Manager is closing.')
    expect(await client.closeGitForQuit()).toEqual([])
    expect(worker.kill).toHaveBeenCalledOnce()
    await refused
  })
})
