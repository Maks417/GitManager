/**
 * Pane sizes that fit the window. The saved sizes stay what the user picked: a window too small for them shows
 * smaller panes, and they come back as it grows. From `NARROW_WINDOW` up, widths are shown exactly as saved.
 */
export const NARROW_WINDOW = 1400

/** Limits of the saved sizes (keep in sync with AppPreferencesSchema). */
export const SIDEBAR_MIN = 140
export const SIDEBAR_MAX = 480
export const SIDEBAR_COLLAPSED = 52
export const DETAIL_MIN = 280
export const DETAIL_MAX = 900
export const INSPECTOR_MIN = 180
export const INSPECTOR_MAX = 900
export const INSPECTOR_FILES_MIN = 140
export const INSPECTOR_FILES_MAX = 480
export const CHANGES_FILES_MIN = 200
export const CHANGES_FILES_MAX = 560

const TOOLBAR_HEIGHT = 48
const SPLITTER = 6
/** Width the commit list keeps beside an inspector docked right. */
const LIST_WIDTH = 300
/** Height it keeps above an inspector docked at the bottom: its bar, the column names and a few commits. */
const LIST_HEIGHT = 170
/** Width everything right of the sidebar keeps when nothing is docked right. */
const MAIN_WIDTH = 520
const DIFF_WIDTH = 280

export interface PaneSizes {
  windowWidth: number
  windowHeight: number
  dock: 'right' | 'bottom'
  sidebarCollapsed: boolean
  sidebarWidth: number
  detailWidth: number
  inspectorHeight: number
  inspectorFilesWidth: number
  changesFilesWidth: number
}

/** A size to show, and the largest one its splitter may set now. */
export interface FittedSize {
  size: number
  max: number
}

export interface PaneFit {
  /** Below `NARROW_WINDOW`. */
  narrow: boolean
  sidebar: FittedSize
  detail: FittedSize
  inspector: FittedSize
  inspectorFiles: FittedSize
  changesFiles: FittedSize
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}

export function fitPanes(sizes: PaneSizes): PaneFit {
  const { windowWidth, windowHeight, dock } = sizes
  const narrow = windowWidth < NARROW_WINDOW

  // The height matters at any width.
  const listRoom = windowHeight - TOOLBAR_HEIGHT - LIST_HEIGHT
  const inspectorRoom = clamp(listRoom, INSPECTOR_MIN, INSPECTOR_MAX)
  const inspector = {
    size: Math.min(sizes.inspectorHeight, inspectorRoom),
    max: Math.min(inspectorRoom, Math.max(220, Math.floor(windowHeight * 0.7)))
  }
  const detailShare = Math.min(DETAIL_MAX, Math.max(360, Math.floor(windowWidth * 0.6)))

  if (!narrow) {
    return {
      narrow,
      sidebar: { size: sizes.sidebarWidth, max: SIDEBAR_MAX },
      detail: { size: sizes.detailWidth, max: detailShare },
      inspector,
      inspectorFiles: { size: sizes.inspectorFilesWidth, max: INSPECTOR_FILES_MAX },
      changesFiles: { size: sizes.changesFilesWidth, max: CHANGES_FILES_MAX }
    }
  }

  const fit = (saved: number, max: number): FittedSize => ({ size: Math.min(saved, max), max })
  // The same limit with or without an open inspector and in Changes, so the sidebar never jumps.
  const besideSidebar = dock === 'right' ? LIST_WIDTH + DETAIL_MIN : MAIN_WIDTH
  const sidebar = fit(sizes.sidebarWidth, clamp(windowWidth - besideSidebar, SIDEBAR_MIN, SIDEBAR_MAX))
  const main = windowWidth - (sizes.sidebarCollapsed ? SIDEBAR_COLLAPSED : sidebar.size)
  const filesRoom = main - SPLITTER - DIFF_WIDTH
  return {
    narrow,
    sidebar,
    detail: fit(sizes.detailWidth, clamp(main - LIST_WIDTH, DETAIL_MIN, detailShare)),
    inspector,
    // Docked right, the stylesheet narrows the file list within the inspector.
    inspectorFiles: fit(
      sizes.inspectorFilesWidth,
      dock === 'right' ? INSPECTOR_FILES_MAX : clamp(filesRoom, INSPECTOR_FILES_MIN, INSPECTOR_FILES_MAX)
    ),
    changesFiles: fit(sizes.changesFilesWidth, clamp(filesRoom, CHANGES_FILES_MIN, CHANGES_FILES_MAX))
  }
}
