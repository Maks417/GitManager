import { describe, expect, it } from 'vitest'
import type { TagInfo } from '../src/shared/ipc'
import { describeTag, sortTags } from '../src/renderer/src/logic/tag-list'

const tag = (name: string, date: number | null, fields: Partial<TagInfo> = {}): TagInfo => ({
  name, date, sha: 'a'.repeat(40), annotated: false, subject: null, ...fields
})
const order = (tags: TagInfo[]): string[] => sortTags(tags).map((t) => t.name)

describe('sortTags', () => {
  it('puts the newest first, whatever the names say', () => {
    expect(order([tag('v2.0', 10), tag('v1.0', 5), tag('v1.1', 20)])).toEqual(['v1.1', 'v2.0', 'v1.0'])
  })

  it('compares the numbers in names within one moment, and puts tags without a date last', () => {
    expect(order([tag('v1.9', 5), tag('blob', null), tag('v1.10', 5), tag('v1.2', 5)])).toEqual(['v1.10', 'v1.9', 'v1.2', 'blob'])
    expect(order([tag('v1.9', null), tag('v1.10', null)])).toEqual(['v1.10', 'v1.9'])
  })

  it('leaves the list it was given alone', () => {
    const tags = [tag('a', 1), tag('b', 2)]
    sortTags(tags)
    expect(tags.map((t) => t.name)).toEqual(['a', 'b'])
  })
})

describe('describeTag', () => {
  it('names the kind, the date and the message', () => {
    const noon = Date.UTC(2026, 0, 15, 12) / 1000
    const lines = describeTag(tag('v1', noon, { annotated: true, subject: 'First release' })).split('\n')
    expect(lines).toEqual(['v1', expect.stringMatching(/^Annotated tag, .*2026/), 'First release'])
    expect(describeTag(tag('v2', noon))).toMatch(/^v2\nLightweight tag, .*2026/)
    expect(describeTag(tag('odd', null, { sha: null }))).toBe('odd\nTag')
  })
})
