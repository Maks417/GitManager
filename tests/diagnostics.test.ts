import { delimiter, join, resolve } from 'path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { crashAction } from '../src/main/crash-decision'
import { buildDiagnosticsText, findProgram, hideHomeFolder, type AppVersions } from '../src/main/diagnostics-text'
import { createRateLimiter } from '../src/main/rate-limit'
import { buildErrorDetails, isHarmlessError } from '../src/renderer/src/logic/error-details'
import { RendererErrorReportSchema } from '../src/shared/ipc/schemas'
import { createRepeatFilter, forwardLog, log, logThreshold, setLogSink, type LogEntry } from '../src/shared/log'

const versions: AppVersions = {
  app: '1.3.0',
  packaged: true,
  electron: '44.0.0',
  chrome: '150.0',
  node: '24.0.0',
  os: 'win32 10.0 x64',
  locale: 'en-US'
}

describe('crashAction', () => {
  it('reloads the first time and asks when the window dies again soon', () => {
    expect(crashAction('crashed', 50_000, null)).toBe('reload')
    expect(crashAction('oom', 59_000, 50_000)).toBe('ask')
    expect(crashAction('crashed', 61_000, 50_000)).toBe('reload')
  })

  it('leaves a window that ended normally alone', () => {
    expect(crashAction('clean-exit', 51_000, 50_000)).toBe('ignore')
  })
})

describe('buildDiagnosticsText', () => {
  it('lists the versions and the log lines', () => {
    expect(buildDiagnosticsText(versions, { version: '2.50.0', path: '/usr/bin/git' }, ['a', 'b'])).toBe(
      [
        'Git Manager 1.3.0',
        'Electron 44.0.0, Chrome 150.0, Node 24.0.0',
        'OS: win32 10.0 x64',
        'Locale: en-US',
        'Git: 2.50.0 (/usr/bin/git)',
        '',
        'Last 2 log lines:',
        'a',
        'b'
      ].join('\n')
    )
  })

  it('says so when Git or the log is missing', () => {
    const text = buildDiagnosticsText({ ...versions, packaged: false }, { version: null, path: null }, [])
    expect(text).toContain('Git Manager 1.3.0 (development build)')
    expect(text).toContain('Git: not found')
    expect(text).toContain('The log is empty.')
  })
})

describe('hideHomeFolder', () => {
  it('replaces the home folder however the path is written', () => {
    const home = String.raw`C:\Users\Dana`
    expect(hideHomeFolder(String.raw`Git: 2.50 (C:\Users\Dana\scoop\git.exe)`, home)).toBe(String.raw`Git: 2.50 (~\scoop\git.exe)`)
    expect(hideHomeFolder(String.raw`{"repo":"C:\\Users\\Dana\\work\\app"}`, home)).toBe(String.raw`{"repo":"~\\work\\app"}`)
    expect(hideHomeFolder('at file:///C:/users/dana/app/index.js', home)).toBe('at file:///~/app/index.js')
    expect(hideHomeFolder('/home/dana/work and /home/Dana/work', '/home/dana/')).toBe('~/work and /home/Dana/work')
  })

  it('leaves the text alone when the home folder is a root', () => {
    expect(hideHomeFolder('/usr/bin/git', '/')).toBe('/usr/bin/git')
    expect(hideHomeFolder(String.raw`C:\x`, 'C:\\')).toBe(String.raw`C:\x`)
  })

  it('is applied to the copied text', () => {
    const text = buildDiagnosticsText(versions, { version: '2.50.0', path: '/home/dana/bin/git' }, ['{"repo":"/home/dana/app"}'], '/home/dana')
    expect(text).toContain('Git: 2.50.0 (~/bin/git)')
    expect(text).toContain('{"repo":"~/app"}')
  })
})

it('findProgram looks a bare name up on PATH', () => {
  const [a, b] = [resolve('a'), resolve('b')]
  const hit = join(b, 'git')
  expect(findProgram('git', [a, '', b].join(delimiter), (path) => path === hit)).toBe(hit)
  expect(findProgram('git', undefined, () => true)).toBeNull()
  expect(findProgram(hit, '', (path) => path === hit)).toBe(hit)
})

it('createRateLimiter holds calls back until the window ends, and counts them', () => {
  const allow = createRateLimiter(2, 1000)
  expect([allow(0), allow(1), allow(2), allow(3)].map((r) => r.allowed)).toEqual([true, true, false, false])
  expect(allow(1000)).toEqual({ allowed: true, skipped: 2 })
  expect(allow(1001)).toEqual({ allowed: true, skipped: 0 })
})

describe('log', () => {
  afterEach(() => setLogSink('main', null))

  it('filters by level and never throws', () => {
    const entries: LogEntry[] = []
    setLogSink('worker', (entry) => entries.push(entry))
    log('debug', 'quiet')
    log('warn', 'loud', { a: 1 })
    expect(entries).toMatchObject([{ level: 'warn', source: 'worker', message: 'loud', details: { a: 1 } }])
    setLogSink('main', vi.fn(() => { throw new Error('disk full') }), 'debug')
    expect(() => forwardLog(entries[0]!)).not.toThrow()
  })

  it('reads the level from the environment', () => {
    expect([undefined, 'debug', ' WARN ', 'constructor', 'x'].map(logThreshold)).toEqual(['info', 'debug', 'warn', 'info', 'info'])
  })

  it('createRepeatFilter reports the same key once per window', () => {
    const repeated = createRepeatFilter(100)
    expect([repeated('a', 0), repeated('b', 1), repeated('a', 99), repeated('a', 100)]).toEqual([false, false, true, false])
  })
})

describe('error details', () => {
  it('builds the copied text and leaves out what is missing', () => {
    expect(
      buildErrorDetails({ version: '1.3.0', area: 'history', message: 'boom', stack: 'Error: boom\n  at x', componentStack: '\n  at Row' })
    ).toBe('Git Manager 1.3.0\nError in: history\nboom\n\nComponent stack:\n  at Row\n\nStack:\nError: boom\n  at x')
    expect(buildErrorDetails({ version: '1', area: 'app', message: 'boom', stack: null })).toBe('Git Manager 1\nError in: app\nboom')
  })

  it('ignores known noise only', () => {
    expect(isHarmlessError(undefined, 'ResizeObserver loop completed with undelivered notifications.')).toBe(true)
    const canceled = Object.assign(new Error('Canceled'), { name: 'Canceled' })
    expect(isHarmlessError(canceled, 'Canceled')).toBe(true)
    expect(isHarmlessError(new Error('Canceled'), 'Canceled')).toBe(false)
  })

  it('cuts long reports and refuses unknown kinds', () => {
    expect(RendererErrorReportSchema.parse({ kind: 'window', message: 'x'.repeat(9000) }).message).toHaveLength(2000)
    expect(RendererErrorReportSchema.safeParse({ kind: 'other', message: 'x' }).success).toBe(false)
  })
})
