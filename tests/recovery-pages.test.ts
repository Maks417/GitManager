import { describe, expect, it } from 'vitest'
import type { RecoveryEntry, RecoveryPage } from '../src/shared/ipc'
import { appendRecoveryPage, recoveryReloadLimit } from '../src/renderer/src/logic/recovery-pages'

const entry = (id: string): RecoveryEntry => ({ id, sha: 'a', kind: 'commit', label: id, createdAt: '', saved: true })
const page = (ids: string[], nextCursor: string | null, recent: string[] = []): RecoveryPage => ({
  saved: ids.map(entry),
  recent: recent.map(entry),
  nextCursor
})

describe('appendRecoveryPage', () => {
  it('adds older backups once, and keeps the HEAD history of the first page', () => {
    const merged = appendRecoveryPage(page(['c', 'b'], 'b', ['HEAD@{0}']), page(['b', 'a'], null))
    expect(merged).toEqual(page(['c', 'b', 'a'], null, ['HEAD@{0}']))
  })
})

describe('recoveryReloadLimit', () => {
  it('asks for as many backups as are shown, within what one request may ask for', () => {
    expect(recoveryReloadLimit(page([], null))).toBe(50)
    expect(recoveryReloadLimit(page(Array.from({ length: 120 }, (_, i) => String(i)), null))).toBe(120)
    expect(recoveryReloadLimit(page(Array.from({ length: 900 }, (_, i) => String(i)), null))).toBe(500)
  })
})
