import { appendFileSync, mkdirSync, readFileSync, renameSync, statSync } from 'fs'
import { join } from 'path'
import type { LogEntry } from '@shared/log'
import { redactText, redactValue } from '@shared/log-redaction'

const LOG_NAME = 'git-manager'
/** One entry never takes more than this, whatever an error carries with it. */
const MAX_LINE_CHARS = 16_000

export interface LogFile {
  write(entry: LogEntry): void
  /** The last `count` lines, oldest first, continued into the previous file when the current one is short. */
  tail(count: number): string[]
}

const LEVEL_LABEL = { debug: 'DEBUG', info: 'INFO ', warn: 'WARN ', error: 'ERROR' } as const

/** One line: time, level, source, message, then the details as JSON. */
export function formatLogEntry(entry: LogEntry): string {
  let details = ''
  if (entry.details) {
    try {
      details = ` ${JSON.stringify(redactValue(entry.details))}`
    } catch {
      // Circular or otherwise not JSON: the message alone still says what happened.
      details = ' {"details":"not serializable"}'
    }
  }
  const message = redactText(entry.message).replace(/\s*[\r\n]+\s*/g, ' ')
  const line = `${entry.time} ${LEVEL_LABEL[entry.level]} ${entry.source.padEnd(8)} ${message}${details}`
  return line.length > MAX_LINE_CHARS ? `${line.slice(0, MAX_LINE_CHARS)}…` : line
}

/**
 * Appends to `<dir>/git-manager.log`. A file that reaches `maxBytes` becomes `git-manager.1.log`, and so on; `keep`
 * counts them all. Every line is written at once, so the last ones before a crash are on disk. Nothing here
 * throws: a full disk or a locked file costs log lines, never the app.
 */
export function createLogFile(options: { dir: string; maxBytes?: number; keep?: number }): LogFile {
  const { dir, maxBytes = 1_000_000, keep = 3 } = options
  const pathOf = (index: number): string => join(dir, index === 0 ? `${LOG_NAME}.log` : `${LOG_NAME}.${index}.log`)
  /** Bytes in the current file; null until it is known. */
  let size: number | null = null

  const readSize = (): number => {
    try {
      return statSync(pathOf(0)).size
    } catch {
      // No file yet.
      return 0
    }
  }

  const rotate = (): void => {
    try {
      for (let index = keep - 2; index >= 0; index--) {
        try {
          // Replaces the oldest file.
          renameSync(pathOf(index), pathOf(index + 1))
        } catch (err) {
          if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err
        }
      }
      size = 0
    } catch {
      // Another program holds one of the files: go on with the current one and try again at the next line.
    }
  }

  const append = (text: string, bytes: number): void => {
    try {
      appendFileSync(pathOf(0), text, 'utf8')
      if (size !== null) size += bytes
    } catch {
      // The first line, or the folder was deleted while the app runs.
      mkdirSync(dir, { recursive: true })
      appendFileSync(pathOf(0), text, 'utf8')
      size = null
    }
  }

  return {
    write(entry) {
      try {
        const text = `${formatLogEntry(entry)}\n`
        const bytes = Buffer.byteLength(text)
        size ??= readSize()
        if (size > 0 && size + bytes > maxBytes) rotate()
        // Rotation keeps failing: stop rather than grow without limit.
        if (size + bytes > maxBytes * 2) return
        append(text, bytes)
      } catch {
        // Full disk or an unwritable profile. There is nowhere left to report it.
        size = null
      }
    },
    tail(count) {
      let lines: string[] = []
      for (let index = 0; index < keep && lines.length < count; index++) {
        try {
          const older = readFileSync(pathOf(index), 'utf8').split('\n').filter(Boolean)
          lines = [...older, ...lines]
        } catch {
          // Not written yet, or not readable now.
          break
        }
      }
      return lines.slice(-count)
    }
  }
}
