import type { MenuState } from '@shared/ipc'

/** What the menu shows for a window with nothing open. */
export const NOTHING_OPEN: MenuState = { hasRepo: false, modalOpen: false }

export interface MenuStateReporter {
  update(state: MenuState): void
}

/**
 * Sends the state once it has been still for `delayMs`, and only when it differs from the last one sent: a dialog
 * that gives way to the next one does not make the menu flicker.
 */
export function createMenuStateReporter(send: (state: MenuState) => void, delayMs = 50): MenuStateReporter {
  let sent: MenuState | null = null
  let timer: ReturnType<typeof setTimeout> | undefined
  return {
    update: (state) => {
      clearTimeout(timer)
      timer = setTimeout(() => {
        const same =
          sent?.hasRepo === state.hasRepo &&
          sent.modalOpen === state.modalOpen &&
          (sent.requestNoun ?? null) === (state.requestNoun ?? null)
        if (same) return
        sent = state
        send(state)
      }, delayMs)
    }
  }
}
