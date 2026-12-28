/** Editing the newest commits of a branch: what the dialog and the Git worker agree on. Steps go oldest first. */

export const EDIT_ACTIONS = ['keep', 'reword', 'squash', 'fixup', 'drop'] as const
export type EditAction = (typeof EDIT_ACTIONS)[number]

/** More commits than this are not edited at once: the dialog lists every one of them. */
export const MAX_EDIT_COMMITS = 200

export interface EditStep {
  sha: string
  action: EditAction
  /** New message of the commit that comes out of this step's group, on the group's first step. */
  message?: string
}

/** The steps that become one commit: a commit that stays, and those combined with it. */
export interface EditGroup<S extends EditStep = EditStep> {
  base: S
  combined: S[]
}

const combines = (action: EditAction): boolean => action === 'squash' || action === 'fixup'

/** The commits the steps result in. A Squash or Fixup without a commit before it belongs to none (see `editProblem`). */
export function editGroups<S extends EditStep>(steps: readonly S[]): EditGroup<S>[] {
  const groups: EditGroup<S>[] = []
  for (const step of steps) {
    if (step.action === 'drop') continue
    if (combines(step.action)) groups[groups.length - 1]?.combined.push(step)
    else groups.push({ base: step, combined: [] })
  }
  return groups
}

/** Reword and Squash give the resulting commit a new message; Keep and Fixup leave the first one's. */
export function needsMessage({ base, combined }: EditGroup): boolean {
  return base.action === 'reword' || combined.some((step) => step.action === 'squash')
}

/** Why these steps cannot be run, in words for the dialog; null when they can. */
export function editProblem(steps: readonly EditStep[]): string | null {
  const first = steps.find((step) => step.action !== 'drop')
  if (!first) return 'Every commit would be dropped. Keep at least one, or use Reset instead.'
  if (combines(first.action)) {
    const name = first.action === 'squash' ? 'Squash' : 'Fixup'
    return first === steps[0]
      ? `The first commit cannot be ${name}: there is no commit above it to combine with.`
      : `${name} needs a commit above it that stays, but every commit above ${first.sha.slice(0, 7)} is dropped.`
  }
  for (const group of editGroups(steps)) {
    if (!needsMessage(group)) continue
    if (!group.base.message?.trim()) return `Enter a message for ${group.base.sha.slice(0, 7)}.`
    if (group.base.message.includes('\0')) return `The message for ${group.base.sha.slice(0, 7)} has a character Git cannot store.`
  }
  return null
}

/** Whether running the steps would change anything. `original` is the order the commits are in now. */
export function changesNothing(steps: readonly EditStep[], original: readonly { sha: string; message: string }[]): boolean {
  return (
    steps.length === original.length &&
    steps.every(({ sha, action, message }, i) => {
      const commit = original[i]!
      if (sha !== commit.sha) return false
      return action === 'keep' || (action === 'reword' && commitMessageText(message ?? '') === commitMessageText(commit.message))
    })
  )
}

/** The message as it is stored: line feeds, and one at the end. Nothing else is touched, not even lines with `#`. */
export function commitMessageText(message: string): string {
  return `${message.replace(/\r\n?/g, '\n').replace(/^\n+|\s+$/g, '')}\n`
}

const MARKED_SUBJECT = /^(squash|fixup|amend)! .*\n*/

/** The message Git would propose for a group: every message in order, without those of Fixup commits. */
export function proposedMessage(messages: { action: EditAction; message: string }[]): string {
  return messages
    .filter(({ action }) => action !== 'fixup')
    // A "squash! …" subject only says where the commit belongs; Git leaves it out too.
    .map(({ action, message }) => (action === 'squash' ? message.replace(MARKED_SUBJECT, '') : message).trim())
    .filter(Boolean)
    .join('\n\n')
}

export interface EditPlan {
  /** Contents of Git's todo list. */
  todo: string
  /** The message Git gets when it asks for one while it is at this commit. */
  messages: { sha: string; message: string }[]
}

/**
 * The todo list for valid steps. Git asks for a message after a `reword` and after the last commit of a group with a
 * `squash`. A reworded commit gets its message before others are combined with it, so that skipping one of those on a
 * conflict does not lose it. Dropped commits are listed, for `rebase.missingCommitsCheck`.
 */
export function buildEditPlan(steps: readonly EditStep[]): EditPlan {
  const verbs = new Map<EditStep, string>()
  const messages: EditPlan['messages'] = []
  for (const group of editGroups(steps)) {
    const { base, combined } = group
    verbs.set(base, base.action === 'reword' ? 'reword' : 'pick')
    for (const step of combined) verbs.set(step, step.action)
    if (!needsMessage(group)) continue
    const message = commitMessageText(base.message ?? '')
    if (base.action === 'reword') messages.push({ sha: base.sha, message })
    const last = combined[combined.length - 1]
    if (last && combined.some((step) => step.action === 'squash')) {
      verbs.set(last, 'squash')
      messages.push({ sha: last.sha, message })
    }
  }
  return { todo: steps.map((step) => `${verbs.get(step) ?? 'drop'} ${step.sha}\n`).join(''), messages }
}
