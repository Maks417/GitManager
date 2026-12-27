import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createLogFile, formatLogEntry } from '../src/main/log-file'
import type { LogEntry } from '../src/shared/log'

const entry = (message: string, details?: Record<string, unknown>): LogEntry => ({
  time: '2026-01-02T03:04:05.678Z',
  level: 'info',
  source: 'main',
  message,
  details
})

describe('formatLogEntry', () => {
  it('writes one redacted line', () => {
    expect(formatLogEntry(entry('Two\nlines', { url: 'https://a:b@host/', stack: 'x\ny' }))).toBe(
      '2026-01-02T03:04:05.678Z INFO  main     Two lines {"url":"https://***@host/","stack":"x\\ny"}'
    )
  })

  it('caps the line and survives details that are not JSON', () => {
    expect(formatLogEntry(entry('x'.repeat(50_000))).length).toBeLessThan(17_000)
    expect(formatLogEntry(entry('big', { n: 1n }))).toContain('not serializable')
  })
})

describe('createLogFile', () => {
  let root: string
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'gm-log-'))
  })
  afterEach(() => rmSync(root, { recursive: true, force: true }))

  it('creates the folder, appends, and continues an existing file', () => {
    const dir = join(root, 'logs')
    createLogFile({ dir }).write(entry('one'))
    createLogFile({ dir }).write(entry('two'))
    const lines = readFileSync(join(dir, 'git-manager.log'), 'utf8').trimEnd().split('\n')
    expect(lines.map((line) => line.split(' ').at(-1))).toEqual(['one', 'two'])
  })

  it('rotates by size and keeps three files', () => {
    const file = createLogFile({ dir: root, maxBytes: 200, keep: 3 })
    for (let i = 0; i < 30; i++) file.write(entry(`line-${i}`))
    expect(readdirSync(root).sort()).toEqual(['git-manager.1.log', 'git-manager.2.log', 'git-manager.log'])
    for (const name of readdirSync(root)) {
      expect(readFileSync(join(root, name)).length).toBeLessThanOrEqual(200)
    }
    expect(readFileSync(join(root, 'git-manager.log'), 'utf8')).toContain('line-29')
  })

  it('reads the last lines across files, oldest first', () => {
    const file = createLogFile({ dir: root, maxBytes: 200, keep: 3 })
    for (let i = 0; i < 30; i++) file.write(entry(`line-${i}`))
    expect(file.tail(5).map((line) => line.split(' ').at(-1))).toEqual([25, 26, 27, 28, 29].map((n) => `line-${n}`))
  })

  it('carries on after its folder is deleted', () => {
    const dir = join(root, 'logs')
    const file = createLogFile({ dir })
    file.write(entry('one'))
    rmSync(dir, { recursive: true })
    file.write(entry('two'))
    expect(file.tail(10)).toHaveLength(1)
  })

  it('never throws when it cannot write', () => {
    const blocked = join(root, 'a-file')
    writeFileSync(blocked, '')
    const file = createLogFile({ dir: join(blocked, 'logs') })
    expect(() => file.write(entry('lost'))).not.toThrow()
    expect(file.tail(10)).toEqual([])
  })
})
