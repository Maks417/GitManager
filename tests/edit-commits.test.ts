import { describe, expect, it } from 'vitest'
import type { EditableCommit } from '@shared/ipc'
import { buildEditPlan, changesNothing, commitMessageText, editProblem, proposedMessage, type EditAction, type EditStep } from '@shared/edit-commits'
import { actionForKey, editCommitsProblem, editSteps, editSummary, messageBoxes, moveRow, type EditRow } from '../src/renderer/src/logic/edit-commits'

const sha = (name: string): string => name.repeat(40)
const [A, B, C, D] = ['a', 'b', 'c', 'd'].map(sha) as [string, string, string, string]
const step = (id: string, action: EditAction = 'keep', message?: string): EditStep => ({ sha: id, action, message })

describe('the todo list', () => {
  it('lists every commit, dropped ones too', () => {
    expect(buildEditPlan([step(B), step(A, 'drop'), step(C, 'fixup')])).toEqual({
      todo: `pick ${B}\ndrop ${A}\nfixup ${C}\n`,
      messages: []
    })
  })

  it('asks for the message of a group once, after its last commit', () => {
    expect(buildEditPlan([step(A, 'keep', 'all'), step(B, 'squash'), step(C, 'fixup'), step(D)])).toEqual({
      todo: `pick ${A}\nsquash ${B}\nsquash ${C}\npick ${D}\n`,
      messages: [{ sha: C, message: 'all\n' }]
    })
  })

  it('gives a reworded commit its message before others are combined with it', () => {
    expect(buildEditPlan([step(A, 'reword', 'new'), step(B, 'fixup')])).toEqual({
      todo: `reword ${A}\nfixup ${B}\n`,
      messages: [{ sha: A, message: 'new\n' }]
    })
    expect(buildEditPlan([step(A, 'reword', 'new'), step(B, 'squash')]).messages.map((m) => m.sha)).toEqual([A, B])
  })
})

describe('validation', () => {
  it.each<[string, EditStep[], RegExp | null]>([
    ['nothing left', [step(A, 'drop'), step(B, 'drop')], /Every commit would be dropped/],
    ['a first squash', [step(A, 'squash', 'x'), step(B)], /first commit cannot be Squash/],
    ['a first fixup', [step(A, 'fixup'), step(B)], /first commit cannot be Fixup/],
    ['a fixup below dropped commits only', [step(A, 'drop'), step(B, 'fixup')], /every commit above bbbbbbb is dropped/],
    ['an empty reword', [step(A, 'reword', ' \n')], /Enter a message for aaaaaaa/],
    ['an empty squash', [step(A), step(B, 'squash')], /Enter a message for aaaaaaa/],
    ['a message for a commit that keeps its own', [step(A, 'keep', ''), step(B, 'fixup')], null],
    ['a valid mix', [step(A, 'drop'), step(B, 'reword', 'b'), step(C, 'squash')], null]
  ])('%s', (_name, steps, problem) => {
    if (problem) expect(editProblem(steps)).toMatch(problem)
    else expect(editProblem(steps)).toBeNull()
  })

  it('knows a list that changes nothing', () => {
    const original = [{ sha: A, message: 'a' }, { sha: B, message: 'b' }]
    expect(changesNothing([step(A), step(B, 'reword', 'b\n')], original)).toBe(true)
    expect(changesNothing([step(B), step(A)], original)).toBe(false)
    expect(changesNothing([step(A), step(B, 'reword', 'c')], original)).toBe(false)
    expect(changesNothing([step(A), step(B, 'fixup')], original)).toBe(false)
  })
})

describe('messages', () => {
  it('are stored with line feeds and one at the end, otherwise untouched', () => {
    expect(commitMessageText('\n# a  \r\n\r\n\r\n; b\n\n')).toBe('# a  \n\n\n; b\n')
  })

  it('are proposed as Git does', () => {
    expect(
      proposedMessage([
        { action: 'keep', message: 'one\n\nbody' },
        { action: 'fixup', message: 'left out' },
        { action: 'squash', message: 'squash! one\n\nmore' },
        { action: 'squash', message: 'two' }
      ])
    ).toBe('one\n\nbody\n\nmore\n\ntwo')
  })
})

describe('the rows of the dialog', () => {
  const commit = (id: string, message: string): EditableCommit => ({
    sha: id, shortSha: id.slice(0, 7), message, authorName: 'Test', authoredAt: '2026-01-01T00:00:00Z', onRemote: false
  })
  const original = [commit(A, 'a'), commit(B, 'b'), commit(C, 'c'), commit(D, 'd')]
  const rows = (...actions: EditAction[]): EditRow[] => actions.map((action, i) => ({ commit: original[i]!, action }))

  it('sums up what will happen', () => {
    expect(editSummary(rows('keep', 'squash', 'fixup', 'drop'), original)).toBe('1 commit stays, 2 are combined into it, 1 is dropped. 1 gets a new message.')
    expect(editSummary(moveRow(rows('keep', 'keep', 'keep', 'keep'), 0, 3), original)).toBe('4 commits stay. The order changes.')
  })

  it('puts the message under the last commit of a group, and keeps what was typed', () => {
    const list = rows('keep', 'squash', 'fixup', 'reword')
    expect(messageBoxes(list, { [A]: 'typed' })).toMatchObject([
      { base: { sha: A }, after: C, size: 3, proposal: 'a\n\nb', text: 'typed' },
      { base: { sha: D }, after: D, size: 1, proposal: 'd', text: 'd' }
    ])
    expect(editSteps(list, { [A]: 'typed', [B]: 'unused' })).toEqual([step(A, 'keep', 'typed'), { sha: B, action: 'squash' }, { sha: C, action: 'fixup' }, step(D, 'reword', 'd')])
  })

  it('moves rows, and stays put at the ends', () => {
    const list = rows('keep', 'keep', 'keep')
    expect(moveRow(list, 0, 2).map((r) => r.commit.sha)).toEqual([B, C, A])
    expect(moveRow(list, 0, -1)).toBe(list)
    expect(moveRow(list, 2, 3)).toBe(list)
  })

  it('takes one key for each action, on any keyboard', () => {
    const plain = { ctrlKey: false, metaKey: false, altKey: false }
    expect(actionForKey({ key: 's', code: 'KeyS', ...plain })).toBe('squash')
    expect(actionForKey({ key: 'D', code: 'KeyD', ...plain })).toBe('drop')
    expect(actionForKey({ key: 'ы', code: 'KeyS', ...plain })).toBe('squash')
    // Dvorak: the letter counts, not the place.
    expect(actionForKey({ key: 'o', code: 'KeyS', ...plain })).toBeNull()
    expect(actionForKey({ key: 's', code: 'KeyS', ...plain, ctrlKey: true })).toBeNull()
    expect(actionForKey({ key: 'Enter', code: 'Enter', ...plain })).toBeNull()
  })
})

describe('why the menu item is off', () => {
  const at = (id: string, ...parents: string[]): { sha: string; parents: string[] } => ({ sha: id, parents })
  const [M, S] = [sha('e'), sha('f')]
  const straight = [at(C, B), at(B, A), at(A)]
  // M merges S, which branched off at A.
  const merged = [at(D, M), at(M, C, S), at(S, A), ...straight]

  it('allows a straight line to HEAD, and leaves the rest to Git when the list is cut', () => {
    expect(editCommitsProblem(A, C, 'main', straight)).toBeNull()
    expect(editCommitsProblem(A, C, 'main', [at(C, B), at(A)])).toBeNull()
  })

  it('says what is in the way', () => {
    expect(editCommitsProblem(A, C, null, straight)).toMatch(/detached/)
    expect(editCommitsProblem(S, C, 'main', [at(S, A), ...straight])).toBe('This commit is not on main.')
    for (const id of [M, C, S, A]) expect(editCommitsProblem(id, D, 'main', merged)).toMatch(/merge commit/)
    expect(editCommitsProblem(sha('9'), D, 'main', merged)).toBe('This commit is not on main.')
    const long = Array.from({ length: 300 }, (_, i) => at(`c${i}`, `c${i + 1}`))
    expect(editCommitsProblem('c299', 'c0', 'main', long)).toMatch(/At most 200/)
  })
})
