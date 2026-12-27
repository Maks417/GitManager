/** Open dialogs, bottom to top. Only the top one reacts to Escape and traps focus. */
export interface ModalStack {
  push(id: symbol): void
  remove(id: symbol): void
  isTop(id: symbol): boolean
  isEmpty(): boolean
  /** Calls `listener` after a dialog opens or closes; returns how to stop. */
  subscribe(listener: () => void): () => void
}

export function createModalStack(): ModalStack {
  const ids: symbol[] = []
  const listeners = new Set<() => void>()
  const changed = (): void => listeners.forEach((listener) => listener())
  return {
    push: (id) => {
      ids.push(id)
      changed()
    },
    remove: (id) => {
      const index = ids.lastIndexOf(id)
      if (index < 0) return
      ids.splice(index, 1)
      changed()
    },
    isTop: (id) => ids.length > 0 && ids[ids.length - 1] === id,
    isEmpty: () => ids.length === 0,
    subscribe: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    }
  }
}

/** The app's open dialogs: every `Modal` registers here while it is on screen. */
export const openModals = createModalStack()
