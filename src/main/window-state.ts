import { z } from 'zod'
import { describeThrown, log } from '@shared/log'
import type { Bounds, DisplayArea } from './window-bounds'

const BoundsSchema = z.object({
  x: z.number().int(),
  y: z.number().int(),
  width: z.number().int().positive(),
  height: z.number().int().positive()
})

export const WindowStateSchema = z.object({
  maximized: z.boolean().default(false).catch(false),
  fullScreen: z.boolean().default(false).catch(false),
  /** Position and size of the ordinary window, also while it is maximized or full screen. */
  bounds: BoundsSchema.optional().catch(undefined),
  /** The display those bounds were on. */
  display: z.object({ id: z.number(), workArea: BoundsSchema }).optional().catch(undefined)
})
export type WindowState = z.infer<typeof WindowStateSchema>

interface AppWindow {
  on(
    event:
      | 'maximize'
      | 'unmaximize'
      | 'enter-full-screen'
      | 'leave-full-screen'
      | 'move'
      | 'resize'
      | 'close',
    listener: () => void
  ): unknown
  maximize(): void
  setFullScreen(value: boolean): void
  isMaximized(): boolean
  isFullScreen(): boolean
  isMinimized(): boolean
  getNormalBounds(): Bounds
}

/** Moving and resizing report every step; the last one is saved after this pause. */
export const SAVE_DELAY_MS = 500

/** Restore before showing the window, so it does not first appear at the default size. */
export function restoreWindowState(win: AppWindow, state: WindowState): void {
  if (state.maximized) win.maximize()
  if (state.fullScreen) win.setFullScreen(true)
}

/**
 * Saves the window's mode, and the bounds it has when neither maximized nor full screen. Minimizing is
 * temporary; the last ordinary window mode is remembered instead. `displayOf` names the display of some bounds.
 */
export function trackWindowState(
  win: AppWindow,
  save: (state: WindowState) => void,
  displayOf: (bounds: Bounds) => DisplayArea
): void {
  let maximized = win.isMaximized()
  let bounds = win.getNormalBounds()
  let timer: ReturnType<typeof setTimeout> | undefined
  const persist = (): void => {
    clearTimeout(timer)
    timer = undefined
    try {
      const fullScreen = win.isFullScreen()
      const minimized = win.isMinimized()
      if (!fullScreen && !minimized) maximized = win.isMaximized()
      // Full screen, some platforms report the whole display as the normal bounds.
      if (!fullScreen && !minimized) bounds = win.getNormalBounds()
      const { id, workArea } = displayOf(bounds)
      save({ maximized, fullScreen, bounds, display: { id, workArea } })
    } catch (err) {
      // An unwritable profile should not stop the window from opening or closing.
      console.error('Could not save the window state:', err)
      log('warn', 'The window state could not be saved', describeThrown(err))
    }
  }
  const persistSoon = (): void => {
    clearTimeout(timer)
    timer = setTimeout(persist, SAVE_DELAY_MS)
  }
  win.on('maximize', persist)
  win.on('unmaximize', persist)
  win.on('enter-full-screen', persist)
  win.on('leave-full-screen', persist)
  win.on('move', persistSoon)
  win.on('resize', persistSoon)
  win.on('close', persist)
}
