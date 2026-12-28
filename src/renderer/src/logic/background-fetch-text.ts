import type { BackgroundFetchState } from '@shared/ipc'
import { SIGN_IN_NEEDED } from '@shared/credentials'
import { explainError } from './git-error-hints'

/** "14:05" for a time today, else with its date: "Dec 27, 14:05". */
export function clockTime(at: number, now: number): string {
  const date = new Date(at)
  const time = date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
  if (date.toDateString() === new Date(now).toDateString()) return time
  return `${date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}, ${time}`
}

/** One line on how fetching in the background stands, for the Sync button and its menu; null when there is nothing to say. */
export function backgroundFetchText(state: BackgroundFetchState | null, now = Date.now()): string | null {
  if (!state) return null
  if (state.running) return 'Fetching in the background…'
  const last = state.lastFetchedAt === null ? '' : ` Last fetched at ${clockTime(state.lastFetchedAt, now)}.`
  if (state.problem?.kind === 'sign-in') return `Background fetch is paused until you fetch, pull or push.${last}`
  if (state.problem) return `Background fetch failed at ${clockTime(state.problem.at, now)} and will try again.${last}`
  return state.lastFetchedAt === null ? null : last.trim()
}

/** The one explanation shown when fetching in the background has given up on a repository. */
export function backgroundFetchPausedNotice(state: BackgroundFetchState, repoName: string): string | null {
  if (state.problem?.kind !== 'sign-in') return null
  const { message } = state.problem
  const why = message === SIGN_IN_NEEDED ? 'The remote asks for a sign-in.' : explainError(message).text
  return `Background fetch is paused for ${repoName}. ${why} It goes on after a Fetch, Pull or Push of yours has worked.`
}
