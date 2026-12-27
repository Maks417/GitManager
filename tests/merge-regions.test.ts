import { describe, expect, it } from 'vitest'
import { parseConflictMarkers } from '../src/merge-core/conflict'
import { countLines, regionAt, regionEdit } from '../src/renderer/src/logic/merge-regions'

const CONFLICT = ['<<<<<<< HEAD', 'ours', '=======', 'theirs', '>>>>>>> topic']

/** Makes the edit the way Monaco does: 1-based positions, the end column not included. */
function resolve(lines: string[], text: string): string {
  const model = { getLineCount: () => lines.length, getLineMaxColumn: (line: number) => lines[line - 1]!.length + 1 }
  const [region] = parseConflictMarkers(lines.join('\n'))
  const { range, text: inserted } = regionEdit(model, region!, text)
  const offset = (line: number, column: number): number =>
    lines.slice(0, line - 1).reduce((sum, l) => sum + l.length + 1, 0) + column - 1
  const all = lines.join('\n')
  return (
    all.slice(0, offset(range.startLineNumber, range.startColumn)) +
    inserted +
    all.slice(offset(range.endLineNumber, range.endColumn))
  )
}

describe('regionEdit', () => {
  it('puts the chosen text in place of the conflict and its markers', () => {
    expect(resolve(['a', ...CONFLICT, 'b'], 'ours')).toBe('a\nours\nb')
    expect(resolve([...CONFLICT], 'ours\ntheirs')).toBe('ours\ntheirs')
  })

  it('removes the lines with one line break when nothing is kept, wherever the conflict is', () => {
    expect(resolve(['a', ...CONFLICT, 'b'], '')).toBe('a\nb')
    expect(resolve([...CONFLICT, 'b'], '')).toBe('b')
    expect(resolve(['a', ...CONFLICT], '')).toBe('a')
    expect(resolve([...CONFLICT], '')).toBe('')
  })
})

describe('regionAt', () => {
  it('finds the conflict that holds a line, markers included', () => {
    const regions = parseConflictMarkers(['a', ...CONFLICT, 'b', ...CONFLICT].join('\n'))
    expect([0, 1, 5, 6, 7, 11, 12].map((line) => regionAt(regions, line))).toEqual([-1, 0, 0, -1, 1, 1, -1])
  })
})

describe('countLines', () => {
  it('counts every kind of line ending, and the empty line after the last one', () => {
    expect(['', 'a', 'a\n', 'a\r\nb\rc\n'].map(countLines)).toEqual([1, 1, 2, 4])
  })
})
