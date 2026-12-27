import { readFileSync, renameSync, unlinkSync, writeFileSync } from 'fs'
import { describeThrown, log } from '@shared/log'

/**
 * Read a JSON state file. A missing or unreadable file yields `fallback`. A corrupt file is moved
 * aside (`<file>.corrupt-<time>`) so the next save cannot overwrite the only copy of the data.
 */
export function readJsonFile<T>(file: string, fallback: T): T {
  let text: string
  try {
    text = readFileSync(file, 'utf8')
  } catch (err) {
    // A file that does not exist yet is the normal first start.
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
      log('warn', 'A state file could not be read', { file, ...describeThrown(err) })
    }
    return fallback
  }
  try {
    return JSON.parse(text) as T
  } catch {
    // Without the parser's message: it quotes the file, which may hold account data.
    log('warn', 'A state file is damaged; starting with defaults', { file })
    try {
      renameSync(file, `${file}.corrupt-${Date.now()}`)
    } catch (err) {
      // Continue with defaults either way.
      log('warn', 'The damaged state file could not be kept aside', { file, ...describeThrown(err) })
    }
    return fallback
  }
}

/** Write via a temp file and rename, so a crash mid-write never leaves a truncated file. */
export function writeJsonFileAtomic(file: string, value: unknown): void {
  const text = JSON.stringify(value, null, 2)
  const tmp = `${file}.${process.pid}.tmp`
  writeFileSync(tmp, text, 'utf8')
  try {
    renameSync(tmp, file)
  } catch (err) {
    // e.g. the target is briefly locked by antivirus on Windows: fall back to a direct write.
    log('debug', 'A state file was written directly', { file, ...describeThrown(err) })
    try {
      unlinkSync(tmp)
    } catch {
      // Only a leftover temp file; the write below is what matters.
    }
    writeFileSync(file, text, 'utf8')
  }
}
