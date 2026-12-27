import type { ConflictRegion } from '@merge-core/conflict'

/** What `regionEdit` reads of a Monaco model. */
interface TextLines {
  getLineCount: () => number
  getLineMaxColumn: (line: number) => number
}

/** An edit as Monaco takes it: 1-based lines and columns, the end column not included. */
interface TextEdit {
  range: { startLineNumber: number; startColumn: number; endLineNumber: number; endColumn: number }
  text: string
}

export const countLines = (text: string): number => text.split(/\r\n|\r|\n/).length

/** The region that holds 0-based result `line`, or -1. */
export function regionAt(regions: readonly ConflictRegion[], line: number): number {
  return regions.findIndex((r) => line >= r.startLine && line <= r.endLine)
}

/** The edit that puts `text` in place of a region's lines, markers included; an empty text removes the lines. */
export function regionEdit(model: TextLines, region: ConflictRegion, text: string): TextEdit {
  const first = region.startLine + 1
  const last = Math.min(region.endLine + 1, model.getLineCount())
  if (text) {
    return { range: { startLineNumber: first, startColumn: 1, endLineNumber: last, endColumn: model.getLineMaxColumn(last) }, text }
  }
  // Remove the lines together with one line break.
  if (last < model.getLineCount()) {
    return { range: { startLineNumber: first, startColumn: 1, endLineNumber: last + 1, endColumn: 1 }, text: '' }
  }
  if (first > 1) {
    const prev = first - 1
    return {
      range: { startLineNumber: prev, startColumn: model.getLineMaxColumn(prev), endLineNumber: last, endColumn: model.getLineMaxColumn(last) },
      text: ''
    }
  }
  return { range: { startLineNumber: first, startColumn: 1, endLineNumber: last, endColumn: model.getLineMaxColumn(last) }, text: '' }
}
