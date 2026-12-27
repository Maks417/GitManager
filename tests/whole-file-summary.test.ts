import { describe, expect, it } from 'vitest'
import type { SubmoduleChange } from '@shared/ipc'
import { formatBytes } from '../src/renderer/src/logic/format-bytes'
import {
  lfsHeadline,
  lfsSideLabel,
  submoduleHeadline,
  submoduleNotes,
  submoduleRowLabel,
  wholeSideNote
} from '../src/renderer/src/logic/whole-file-summary'

const A = { sha: 'a'.repeat(40), subject: 'first' }
const B = { sha: 'b'.repeat(40), subject: null }
const change = (over: Partial<SubmoduleChange>): SubmoduleChange => ({
  old: A, new: B, checkedOut: true, counts: null, added: [], removed: [],
  modifiedContent: false, untrackedContent: false, conflicted: false, ...over
})

describe('submodule summary', () => {
  it.each<[string, Partial<SubmoduleChange>]>([
    ['Submodule added', { old: null }],
    ['Submodule removed', { new: null }],
    ['Submodule has 1 new commit', { counts: { added: 1, removed: 0 } }],
    ['Submodule rewound by 2 commits', { counts: { added: 0, removed: 2 } }],
    ['Submodule moved to other commits: 3 new, 2 left behind', { counts: { added: 3, removed: 2 } }],
    ['Submodule moved to another commit', {}],
    ['Submodule has modified content', { new: A, modifiedContent: true }],
    ['Submodule has modified content and untracked content', { new: A, modifiedContent: true, untrackedContent: true }],
    ['Submodule is unchanged', { new: A }],
    ['Both sides changed the submodule', { conflicted: true }]
  ])('%s', (headline, over) => expect(submoduleHeadline(change(over))).toBe(headline))

  it('says what cannot be shown or staged', () => {
    expect(submoduleNotes(change({ checkedOut: false }), null)).toEqual(['It is not checked out here, so only commit ids are shown.'])
    expect(submoduleNotes(change({}), null)).toEqual(['The submodule does not have both commits, so only their ids are shown.'])
    expect(submoduleNotes(change({ new: A, untrackedContent: true }), 'unstaged').join()).toMatch(/new files inside.*cannot be staged here/)
    expect(submoduleNotes(change({ counts: { added: 1, removed: 0 } }), 'staged')).toEqual([])
    expect(submoduleRowLabel({ newCommits: true, modifiedContent: true, untrackedContent: false })).toBe(
      'Submodule: another commit is checked out, modified content'
    )
  })
})

describe('LFS summary', () => {
  const file = (oid: string | null, mb: number) => ({ oid, size: mb * 1024 * 1024 })
  it('compares sizes', () => {
    expect(lfsHeadline({ old: file('a', 12.3), new: file('b', 14.1) })).toBe('LFS file changed: 12.3 MB → 14.1 MB')
    expect(lfsHeadline({ old: file('a', 1), new: file('a', 1) })).toBe('LFS file with unchanged content')
    expect(lfsHeadline({ old: null, new: file('a', 2048) })).toBe('LFS file added: 2.0 GB')
    expect(lfsHeadline({ old: file('a', 1), new: null })).toBe('LFS file removed: 1.0 MB')
    expect(lfsHeadline({ old: file(null, 1), new: file('b', 1) })).toBe('File moved to Git LFS: 1.0 MB → 1.0 MB')
    expect(lfsSideLabel(file('0123456789abcdef', 1))).toBe('0123456789 · 1.0 MB')
    expect(formatBytes(812)).toBe('812 B')
  })
})

it('a conflict names what each side holds', () => {
  expect(wholeSideNote({ submodule: { ours: A, theirs: null } })).toMatch(/ours is at aaaaaaa first, theirs at no submodule/)
  expect(wholeSideNote({ lfs: { ours: { oid: null, size: 5 }, theirs: null } })).toMatch(/ours: the file itself · 5 B, theirs: deleted/)
})
