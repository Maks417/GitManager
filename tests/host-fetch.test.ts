import { EventEmitter } from 'node:events'
import { beforeEach, describe, expect, it, vi } from 'vitest'

/** Electron's `ClientRequest`, as far as the app uses it. It emits `close` once the request is sent. */
class FakeRequest extends EventEmitter {
  headers: Record<string, string> = {}
  aborted = false
  setHeader(name: string, value: string): void {
    this.headers[name] = value
  }
  end(): void {
    queueMicrotask(() => this.emit('close'))
  }
  abort(): void {
    this.aborted = true
    this.emit('abort')
  }
}

const requests: Array<{ options: unknown; request: FakeRequest }> = []
vi.mock('electron', () => ({
  net: {
    request: (options: unknown) => {
      const request = new FakeRequest()
      requests.push({ options, request })
      return request
    }
  }
}))

import { electronFetch } from '../src/main/providers/host-fetch'

const URL = 'https://git.example.org/api/v4/user'

/** Lets the request's own `close` happen first, as it does in the app. */
const sent = (): Promise<void> => new Promise((resolve) => setTimeout(resolve))

function answer(request: FakeRequest, statusCode: number, headers: Record<string, string | string[]>, body = ''): void {
  const message = Object.assign(new EventEmitter(), { statusCode, headers })
  request.emit('response', message)
  if (body) message.emit('data', Buffer.from(body))
  message.emit('end')
}

beforeEach(() => {
  requests.length = 0
})

describe('electronFetch', () => {
  it('sends the headers and returns the answer', async () => {
    const result = electronFetch(URL, { headers: { 'PRIVATE-TOKEN': 't' }, signal: new AbortController().signal })
    const { options, request } = requests[0]!
    expect(options).toEqual({ url: URL, redirect: 'manual', cache: 'no-store' })
    expect(request.headers).toEqual({ 'PRIVATE-TOKEN': 't' })
    answer(request, 200, { link: '<x>; rel="next"', 'set-cookie': ['a=1', 'b=2'] }, '{"id":1}')
    const res = await result
    expect(await res.json()).toEqual({ id: 1 })
    expect(res.headers.get('link')).toBe('<x>; rel="next"')
  })

  it('returns a redirect with its target and stops the request', async () => {
    const result = electronFetch(URL, { headers: {}, signal: new AbortController().signal })
    requests[0]!.request.emit('redirect', 302, 'GET', 'https://elsewhere.example.net/', {})
    const res = await result
    expect([res.status, res.headers.get('location')]).toEqual([302, 'https://elsewhere.example.net/'])
    expect(requests[0]!.request.aborted).toBe(true)
  })

  it('still times out while it waits for an answer', async () => {
    const controller = new AbortController()
    const result = electronFetch(URL, { headers: {}, signal: controller.signal })
    await sent()
    controller.abort(new Error('timed out'))
    await expect(result).rejects.toThrow('timed out')
    expect(requests[0]!.request.aborted).toBe(true)
  })

  it('reports network errors and accepts an answer without a body', async () => {
    const failed = electronFetch(URL, { headers: {}, signal: new AbortController().signal })
    requests[0]!.request.emit('error', new Error('net::ERR_CERT_AUTHORITY_INVALID'))
    await expect(failed).rejects.toThrow('net::ERR_CERT_AUTHORITY_INVALID')
    const empty = electronFetch(URL, { headers: {}, signal: new AbortController().signal })
    answer(requests[1]!.request, 304, {})
    expect((await empty).status).toBe(304)
  })
})
