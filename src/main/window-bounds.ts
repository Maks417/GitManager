/** Smallest window, frame included. The layout is made to work down to it (docs/brandbook.md, "Narrow windows"). */
export const WINDOW_MIN = { width: 760, height: 520 } as const
/** Size of the first window, before the user has picked one. */
export const WINDOW_DEFAULT = { width: 1440, height: 900 } as const

export interface Bounds {
  x: number
  y: number
  width: number
  height: number
}

export interface DisplayArea {
  id: number
  workArea: Bounds
}

export interface Size {
  width: number
  height: number
}

/** Windows reports a window snapped to an edge with its invisible resize border, about 8 px past that edge. */
const FRAME_SLACK = 8

function overlapArea(a: Bounds, b: Bounds): number {
  const width = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)
  const height = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y)
  return width > 0 && height > 0 ? width * height : 0
}

/** Squared distance between the nearest points of two rectangles; 0 when they touch or overlap. */
function gap(a: Bounds, b: Bounds): number {
  const dx = Math.max(0, a.x - (b.x + b.width), b.x - (a.x + a.width))
  const dy = Math.max(0, a.y - (b.y + b.height), b.y - (a.y + a.height))
  return dx * dx + dy * dy
}

function nearestDisplay(bounds: Bounds, displays: DisplayArea[]): DisplayArea {
  return displays.reduce((best, display) => {
    const gain = overlapArea(bounds, display.workArea) - overlapArea(bounds, best.workArea)
    if (gain !== 0) return gain > 0 ? display : best
    return gap(bounds, display.workArea) < gap(bounds, best.workArea) ? display : best
  })
}

/** The whole window is on screen, possibly across several displays. */
function fullyVisible(bounds: Bounds, displays: DisplayArea[]): boolean {
  const inner = {
    x: bounds.x + FRAME_SLACK,
    y: bounds.y,
    width: bounds.width - 2 * FRAME_SLACK,
    height: bounds.height - FRAME_SLACK
  }
  const visible = displays.reduce((sum, display) => sum + overlapArea(inner, display.workArea), 0)
  return visible >= inner.width * inner.height
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}

/**
 * Where to open a window saved at `saved` on the display `savedOn`, given the displays there are now. A
 * display that moved in the arrangement (or whose neighbour changed scale) takes its window along. Bounds that
 * are still fully visible stay as they are; others are moved, and only then shrunk, into the nearest work area.
 */
export function fitWindowBounds(
  saved: Bounds,
  savedOn: DisplayArea | undefined,
  displays: DisplayArea[],
  min: Size = WINDOW_MIN
): Bounds {
  const sized = {
    ...saved,
    width: Math.max(min.width, saved.width),
    height: Math.max(min.height, saved.height)
  }
  if (displays.length === 0) return sized
  const same = savedOn && displays.find((display) => display.id === savedOn.id)
  const wanted =
    same && savedOn
      ? {
          ...sized,
          x: sized.x + same.workArea.x - savedOn.workArea.x,
          y: sized.y + same.workArea.y - savedOn.workArea.y
        }
      : sized
  if (fullyVisible(wanted, displays)) return wanted

  const { workArea } = nearestDisplay(wanted, displays)
  const width = Math.max(min.width, Math.min(wanted.width, workArea.width))
  const height = Math.max(min.height, Math.min(wanted.height, workArea.height))
  return {
    // A work area smaller than the minimum keeps the title bar and the left edge reachable.
    x: clamp(wanted.x, workArea.x, Math.max(workArea.x, workArea.x + workArea.width - width)),
    y: clamp(wanted.y, workArea.y, Math.max(workArea.y, workArea.y + workArea.height - height)),
    width,
    height
  }
}

/** Size of a window without saved bounds: the default, within the display it opens on. */
export function defaultWindowSize(workArea: Size): Size {
  return {
    width: clamp(workArea.width, WINDOW_MIN.width, WINDOW_DEFAULT.width),
    height: clamp(workArea.height, WINDOW_MIN.height, WINDOW_DEFAULT.height)
  }
}
