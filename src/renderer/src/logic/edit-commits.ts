import type { EditableCommit } from '@shared/ipc'
import {
  editGroups,
  MAX_EDIT_COMMITS,
  needsMessage,
  proposedMessage,
  type EditAction,
  type EditStep
} from '@shared/edit-commits'

/** What the commit menu knows of a commit. */
interface HistoryCommit {
  sha: string
  parents: readonly string[]
}

/**
 * Why the commits from `sha` up to HEAD cannot be edited, as far as the loaded history tells; null when they can, or
 * when only Git knows (the list is searched or not loaded that far).
 */
export function editCommitsProblem(
  sha: string,
  headSha: string | null,
  branch: string | null,
  commits: readonly HistoryCommit[]
): string | null {
  if (!branch) return 'Check out a branch first: HEAD is detached.'
  if (!headSha) return 'There are no commits yet.'
  const bySha = new Map(commits.map((commit) => [commit.sha, commit]))
  // From HEAD down: a straight line to the commit can be edited.
  let count = 0
  for (let at = bySha.get(headSha); at; at = bySha.get(at.parents[0] ?? '')) {
    count++
    if (at.parents.length > 1) {
      return at.sha !== sha && isMissing(sha, at, bySha)
        ? `This commit is not on ${branch}.`
        : 'There is a merge commit from here to the newest commit. Only commits after the last merge can be edited.'
    }
    if (count > MAX_EDIT_COMMITS) return `At most ${MAX_EDIT_COMMITS} commits can be edited at once.`
    if (at.sha === sha) return null
    if (at.parents.length === 0) return `This commit is not on ${branch}.`
  }
  return null
}

/** Whether `sha` is for certain no ancestor of `from`: every line down from it is loaded, and none has it. */
function isMissing(sha: string, from: HistoryCommit, bySha: ReadonlyMap<string, HistoryCommit>): boolean {
  const seen = new Set<string>([from.sha])
  const open = [...from.parents]
  while (open.length > 0) {
    const next = open.pop()!
    if (next === sha) return false
    if (seen.has(next)) continue
    seen.add(next)
    const commit = bySha.get(next)
    if (!commit) return false
    open.push(...commit.parents)
  }
  return true
}

/** One row of the dialog, oldest commit first. */
export interface EditRow {
  commit: EditableCommit
  action: EditAction
}

/** Messages the user has typed, by the first commit of the group they are for. */
export type EditedMessages = Readonly<Record<string, string>>

export const ACTION_LABELS: Record<EditAction, string> = {
  keep: 'Keep',
  reword: 'Reword',
  squash: 'Squash',
  fixup: 'Fixup',
  drop: 'Drop'
}

const ACTION_KEYS: Record<string, EditAction> = { k: 'keep', r: 'reword', s: 'squash', f: 'fixup', d: 'drop' }

/** The action a key stands for. On a keyboard without Latin letters the key in the same place counts. */
export function actionForKey(e: { key: string; code: string; ctrlKey: boolean; metaKey: boolean; altKey: boolean }): EditAction | null {
  if (e.ctrlKey || e.metaKey || e.altKey) return null
  const letter = /^[a-z]$/i.test(e.key) ? e.key : (/^[^\x20-\x7e]$/.test(e.key) && /^Key([A-Z])$/.exec(e.code)?.[1]) || ''
  return ACTION_KEYS[letter.toLowerCase()] ?? null
}

/** The rows with the one at `from` moved to `to`; the same rows when that is no move. */
export function moveRow(rows: readonly EditRow[], from: number, to: number): readonly EditRow[] {
  if (from === to || from < 0 || to < 0 || from >= rows.length || to >= rows.length) return rows
  const next = [...rows]
  const [row] = next.splice(from, 1)
  next.splice(to, 0, row!)
  return next
}

/** A message to enter: shown after the last row of the commits that become one. */
export interface MessageBox {
  /** The first commit of the group; its key in EditedMessages. */
  base: EditableCommit
  /** The sha of the row the box goes under. */
  after: string
  /** Commits that become one, the first included. */
  size: number
  proposal: string
  text: string
}

/** The message boxes the rows need. */
export function messageBoxes(rows: readonly EditRow[], edited: EditedMessages): MessageBox[] {
  const commits = new Map(rows.map(({ commit }) => [commit.sha, commit]))
  return editGroups(rows.map(({ commit, action }) => ({ sha: commit.sha, action })))
    .filter(needsMessage)
    .map(({ base, combined }) => {
      const group = [base, ...combined]
      const proposal = proposedMessage(group.map(({ sha, action }) => ({ action, message: commits.get(sha)!.message })))
      return {
        base: commits.get(base.sha)!,
        after: group[group.length - 1]!.sha,
        size: group.length,
        proposal,
        text: edited[base.sha] ?? proposal
      }
    })
}

/** What the Git worker is asked to do. */
export function editSteps(rows: readonly EditRow[], edited: EditedMessages): EditStep[] {
  const texts = new Map(messageBoxes(rows, edited).map((box) => [box.base.sha, box.text]))
  return rows.map(({ commit, action }) => {
    const message = texts.get(commit.sha)
    return message === undefined ? { sha: commit.sha, action } : { sha: commit.sha, action, message }
  })
}

const count = (n: number, verb: [one: string, many: string]): string => `${n} ${n === 1 ? verb[0] : verb[1]}`

/** What will happen, in one line: "3 commits stay, 2 are combined into them, 1 is dropped. 1 gets a new message." */
export function editSummary(rows: readonly EditRow[], original: readonly EditableCommit[]): string {
  const groups = editGroups(rows.map(({ commit, action }) => ({ sha: commit.sha, action })))
  const combined = rows.filter(({ action }) => action === 'squash' || action === 'fixup').length
  const dropped = rows.filter(({ action }) => action === 'drop').length
  const messages = groups.filter(needsMessage).length
  const parts = [`${groups.length} ${groups.length === 1 ? 'commit stays' : 'commits stay'}`]
  if (combined > 0) parts.push(`${count(combined, ['is', 'are'])} combined into ${groups.length === 1 ? 'it' : 'them'}`)
  if (dropped > 0) parts.push(`${count(dropped, ['is', 'are'])} dropped`)
  const sentences = [parts.join(', ')]
  if (messages > 0) sentences.push(`${count(messages, ['gets', 'get'])} a new message`)
  if (rows.some(({ commit }, i) => commit.sha !== original[i]?.sha)) sentences.push('The order changes')
  return `${sentences.join('. ')}.`
}
