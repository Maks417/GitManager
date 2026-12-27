import type { RecoveryPage } from '@shared/ipc'
import { RECOVERY_PAGE_SIZE } from '@shared/recovery-limits'

/** The list with its next page of older backups added. The HEAD history came with the first page. */
export function appendRecoveryPage(current: RecoveryPage, next: RecoveryPage): RecoveryPage {
  const known = new Set(current.saved.map((entry) => entry.id))
  return {
    saved: [...current.saved, ...next.saved.filter((entry) => !known.has(entry.id))],
    recent: current.recent,
    nextCursor: next.nextCursor
  }
}

/** How many backups a reload asks for, so that removing one far down does not fold the list up again. */
export function recoveryReloadLimit(current: RecoveryPage): number {
  // The most one request may ask for.
  return Math.min(500, Math.max(RECOVERY_PAGE_SIZE, current.saved.length))
}
