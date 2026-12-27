/**
 * Logging for the main process and the Git worker. Each process sets a sink at startup: main writes to the log
 * file (src/main/log-file.ts), the worker sends its entries to main. Without a sink (tests) nothing happens.
 */
export type LogLevel = 'debug' | 'info' | 'warn' | 'error'
export type LogSource = 'main' | 'worker' | 'renderer'
export type LogDetails = Record<string, unknown>

export interface LogEntry {
  /** ISO timestamp, taken where the event happened. */
  time: string
  level: LogLevel
  source: LogSource
  message: string
  details?: LogDetails
}

const LEVEL_ORDER: Record<LogLevel, number> = { debug: 0, info: 1, warn: 2, error: 3 }

/** The lowest level that is logged: `info`, or the one named by `GIT_MANAGER_LOG`. */
export function logThreshold(value: string | undefined): LogLevel {
  const wanted = value?.trim().toLowerCase() ?? ''
  return Object.hasOwn(LEVEL_ORDER, wanted) ? (wanted as LogLevel) : 'info'
}

let sink: ((entry: LogEntry) => void) | null = null
let ownSource: LogSource = 'main'
let threshold: LogLevel = 'info'

export function setLogSink(
  source: LogSource,
  write: ((entry: LogEntry) => void) | null,
  level: LogLevel = 'info'
): void {
  ownSource = source
  sink = write
  threshold = level
}

/** Pass on an entry that another process made. */
export function forwardLog(entry: LogEntry): void {
  if (!sink || LEVEL_ORDER[entry.level] < LEVEL_ORDER[threshold]) return
  try {
    sink(entry)
  } catch {
    // Logging must never break what it reports on.
  }
}

export function log(level: LogLevel, message: string, details?: LogDetails): void {
  forwardLog({ time: new Date().toISOString(), level, source: ownSource, message, ...(details ? { details } : {}) })
}

/** What is worth keeping of a thrown value. */
export function describeThrown(err: unknown): { error: string; stack?: string } {
  if (err instanceof Error) return { error: err.message, ...(err.stack ? { stack: err.stack } : {}) }
  return { error: String(err) }
}

/**
 * Tells whether something happened before within `windowMs`, so that a background read failing every few
 * seconds takes one line in the log instead of filling it.
 */
export function createRepeatFilter(windowMs: number, maxKeys = 200): (key: string, now?: number) => boolean {
  const seen = new Map<string, number>()
  return (key, now = Date.now()) => {
    const last = seen.get(key)
    if (last !== undefined && now - last < windowMs) return true
    seen.delete(key)
    seen.set(key, now)
    if (seen.size > maxKeys) seen.delete(seen.keys().next().value as string)
    return false
  }
}
