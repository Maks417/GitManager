/** Limits of the saved column widths (keep in sync with AppPreferencesSchema). */
export const GRAPH_COL_MAX = 560
export const DATE_COL_MIN = 72
export const DATE_COL_MAX = 220
export const AUTHOR_COL_MIN = 100
export const AUTHOR_COL_MAX = 360

/** Width the commit message keeps in a narrow window before other columns go. */
const MESSAGE_WIDTH = 180
/** `.history-row`: its side padding and the gap between columns. */
const ROW_PADDING = 24
const COLUMN_GAP = 8

export interface HistoryColumnsInput {
  /** Inner width of the list; 0 until it is measured. */
  listWidth: number
  /** The window is narrow: only then do columns give way. */
  narrow: boolean
  graph: number
  /** What the lanes of the loaded commits need. */
  graphMin: number
  date: number
  author: number
}

export interface HistoryColumns {
  graph: number
  showDate: boolean
  showAuthor: boolean
  /** The widest each column edge may be dragged: a drag never makes a column disappear. */
  graphMax: number
  dateMax: number
  authorMax: number
  /** The value of `grid-template-columns`. */
  template: string
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}

/**
 * The columns of the commit list. In a narrow window the graph shrinks to its lanes, then the author and then
 * the date are left out, so that the message stays readable. The saved widths are not changed.
 */
export function fitHistoryColumns(input: HistoryColumnsInput): HistoryColumns {
  const { listWidth, narrow, graphMin, date, author } = input
  const wanted = Math.max(input.graph, graphMin)
  const build = (graph: number, showDate: boolean, showAuthor: boolean): HistoryColumns => {
    const others = (showDate ? date : 0) + (showAuthor ? author : 0)
    const gaps = COLUMN_GAP * (1 + (showDate ? 1 : 0) + (showAuthor ? 1 : 0))
    /** What the graph and the shown columns may take together. */
    const room = narrow && listWidth > 0 ? listWidth - ROW_PADDING - gaps - MESSAGE_WIDTH : Infinity
    const tracks = [`${graph}px`, 'minmax(120px, 1fr)']
    if (showDate) tracks.push(`${date}px`)
    if (showAuthor) tracks.push(`${author}px`)
    return {
      graph,
      showDate,
      showAuthor,
      graphMax: Math.max(graphMin, Math.min(GRAPH_COL_MAX, room - others)),
      dateMax: clamp(room - graphMin - (others - date), DATE_COL_MIN, DATE_COL_MAX),
      authorMax: clamp(room - graphMin - (others - author), AUTHOR_COL_MIN, AUTHOR_COL_MAX),
      template: tracks.join(' ')
    }
  }
  if (!narrow || listWidth <= 0) return build(wanted, true, true)

  const graphRoom = (columns: number[]): number =>
    listWidth - ROW_PADDING - MESSAGE_WIDTH - COLUMN_GAP - columns.reduce((sum, w) => sum + w + COLUMN_GAP, 0)
  const all = graphRoom([date, author])
  if (all >= graphMin) return build(Math.min(wanted, all), true, true)
  const noAuthor = graphRoom([date])
  if (noAuthor >= graphMin) return build(Math.min(wanted, noAuthor), true, false)
  return build(clamp(graphRoom([]), graphMin, wanted), false, false)
}
