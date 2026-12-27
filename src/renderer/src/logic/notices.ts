/** Warnings that stay until the user closes them, unlike the error banner, which the next action clears. */
export interface Notice {
  id: string
  message: string
}

export interface NoticeState {
  shown: readonly Notice[]
  /** Closed by the user: not shown again until the app restarts. */
  dismissed: readonly string[]
}

export const NO_NOTICES: NoticeState = { shown: [], dismissed: [] }

/** Shows, replaces or (with null) takes back a notice. One the user has closed stays closed. */
export function setNotice(state: NoticeState, id: string, message: string | null): NoticeState {
  if (message !== null && state.dismissed.includes(id)) return state
  const current = state.shown.find((notice) => notice.id === id)
  if ((current?.message ?? null) === message) return state
  if (message === null) return { ...state, shown: state.shown.filter((notice) => notice.id !== id) }
  return {
    ...state,
    shown: current
      ? state.shown.map((notice) => (notice.id === id ? { id, message } : notice))
      : [...state.shown, { id, message }]
  }
}

export function dismissNotice(state: NoticeState, id: string): NoticeState {
  if (state.dismissed.includes(id)) return state
  return { shown: state.shown.filter((notice) => notice.id !== id), dismissed: [...state.dismissed, id] }
}
