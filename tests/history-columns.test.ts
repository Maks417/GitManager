import { describe, expect, it } from 'vitest'
import { fitHistoryColumns, type HistoryColumnsInput } from '../src/renderer/src/logic/history-columns'

const input = (listWidth: number, more: Partial<HistoryColumnsInput> = {}): HistoryColumnsInput => ({
  listWidth,
  narrow: true,
  graph: 140,
  graphMin: 80,
  date: 110,
  author: 180,
  ...more
})
const messageWidth = (listWidth: number, more: Partial<HistoryColumnsInput> = {}): number => {
  const given = input(listWidth, more)
  const cols = fitHistoryColumns(given)
  const shown = [cols.graph, ...(cols.showDate ? [given.date] : []), ...(cols.showAuthor ? [given.author] : [])]
  return listWidth - 24 - shown.reduce((sum, width) => sum + width + 8, 0)
}

describe('fitHistoryColumns', () => {
  it('shows every column as saved in a wide window, however narrow the list', () => {
    const cols = fitHistoryColumns(input(300, { narrow: false }))
    expect(cols).toMatchObject({ graph: 140, showDate: true, showAuthor: true, graphMax: 560, dateMax: 220, authorMax: 360 })
    expect(cols.template).toBe('140px minmax(120px, 1fr) 110px 180px')
  })

  it('shows every column until the list is measured', () => {
    expect(fitHistoryColumns(input(0))).toMatchObject({ graph: 140, showDate: true, showAuthor: true })
  })

  it('narrows the graph, then drops the author, then the date', () => {
    expect(fitHistoryColumns(input(900))).toMatchObject({ graph: 140, showDate: true, showAuthor: true })
    expect(fitHistoryColumns(input(620))).toMatchObject({ graph: 102, showDate: true, showAuthor: true })
    expect(fitHistoryColumns(input(540))).toMatchObject({ graph: 140, showDate: true, showAuthor: false })
    expect(fitHistoryColumns(input(380))).toMatchObject({ graph: 140, showDate: false, showAuthor: false })
    expect(fitHistoryColumns(input(380)).template).toBe('140px minmax(120px, 1fr)')
    expect(fitHistoryColumns(input(300)).graph).toBe(88)
  })

  it('keeps the message readable at every width', () => {
    for (let width = 300; width < 1200; width += 7) expect(messageWidth(width)).toBeGreaterThanOrEqual(180)
  })

  it('never cuts the lanes of the graph', () => {
    expect(fitHistoryColumns(input(300, { graphMin: 260 })).graph).toBe(260)
    expect(fitHistoryColumns(input(300, { graphMin: 260 })).graphMax).toBe(260)
  })

  it('lets no drag make a column disappear', () => {
    for (const width of [480, 540, 620, 700, 900]) {
      const before = fitHistoryColumns(input(width))
      const drags: Partial<HistoryColumnsInput>[] = [{ graph: before.graphMax }]
      if (before.showDate) drags.push({ date: before.dateMax })
      if (before.showAuthor) drags.push({ author: before.authorMax })
      for (const drag of drags) {
        const after = fitHistoryColumns(input(width, drag))
        expect([after.showDate, after.showAuthor]).toEqual([before.showDate, before.showAuthor])
      }
    }
  })
})
