import { EventEmitter } from 'events'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  restoreWindowState,
  SAVE_DELAY_MS,
  trackWindowState,
  WindowStateSchema,
  type WindowState
} from '../src/main/window-state'

const BOUNDS = { x: 40, y: 30, width: 1200, height: 800 }
const DISPLAY = { id: 7, workArea: { x: 0, y: 0, width: 1920, height: 1040 } }
const displayOf = (): typeof DISPLAY => DISPLAY
const at = { bounds: BOUNDS, display: DISPLAY }

class FakeWindow extends EventEmitter {
  maximized = false
  fullScreen = false
  minimized = false
  bounds = BOUNDS
  maximize(): void { this.maximized = true; this.emit('maximize') }
  setFullScreen(value: boolean): void {
    this.fullScreen = value
    this.emit(value ? 'enter-full-screen' : 'leave-full-screen')
  }
  isMaximized(): boolean { return this.maximized }
  isFullScreen(): boolean { return this.fullScreen }
  isMinimized(): boolean { return this.minimized }
  getNormalBounds(): typeof BOUNDS { return this.bounds }
}

describe('window state', () => {
  it('restores maximized and fullscreen modes and accepts older profiles without saved state', () => {
    expect(WindowStateSchema.parse({})).toEqual({ maximized: false, fullScreen: false })
    expect(WindowStateSchema.parse({ maximized: 'yes', fullScreen: true })).toEqual({ maximized: false, fullScreen: true })
    const win = new FakeWindow()
    restoreWindowState(win, { maximized: true, fullScreen: true })
    expect(win.isMaximized()).toBe(true)
    expect(win.isFullScreen()).toBe(true)
  })

  it('persists mode changes and the final state for the next launch', () => {
    const win = new FakeWindow()
    const saved: WindowState[] = []
    trackWindowState(win, (state) => saved.push(state), displayOf)
    win.maximize()
    win.setFullScreen(true)
    win.setFullScreen(false)
    win.maximized = false
    win.emit('unmaximize')
    win.emit('close')
    expect(saved).toEqual([
      { maximized: true, fullScreen: false, ...at },
      { maximized: true, fullScreen: true, ...at },
      { maximized: true, fullScreen: false, ...at },
      { maximized: false, fullScreen: false, ...at },
      { maximized: false, fullScreen: false, ...at }
    ])
    const reopened = new FakeWindow()
    restoreWindowState(reopened, saved[saved.length - 1]!)
    expect(reopened.isMaximized()).toBe(false)
    expect(reopened.isFullScreen()).toBe(false)
  })

  it('keeps maximized mode when a minimized window is closed', () => {
    const win = new FakeWindow()
    const save = vi.fn()
    trackWindowState(win, save, displayOf)
    win.maximize()
    win.minimized = true
    win.maximized = false
    win.emit('close')
    expect(save).toHaveBeenLastCalledWith({ maximized: true, fullScreen: false, ...at })
  })

  it('keeps fullscreen mode when closing and tolerates an unwritable profile', () => {
    const win = new FakeWindow()
    const save = vi.fn()
    trackWindowState(win, save, displayOf)
    win.setFullScreen(true)
    win.emit('close')
    expect(save).toHaveBeenLastCalledWith({ maximized: false, fullScreen: true, ...at })
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const locked = new FakeWindow()
      trackWindowState(locked, () => { throw new Error('profile is read-only') }, displayOf)
      expect(() => locked.emit('close')).not.toThrow()
      expect(log).toHaveBeenCalledOnce()
    } finally { log.mockRestore() }
  })

  describe('bounds', () => {
    afterEach(() => vi.useRealTimers())

    it('saves the last position once moving and resizing stop, and drops a pending save on close', () => {
      vi.useFakeTimers()
      const win = new FakeWindow()
      const save = vi.fn()
      trackWindowState(win, save, displayOf)
      win.emit('move')
      vi.advanceTimersByTime(SAVE_DELAY_MS - 1)
      win.bounds = { x: 100, y: 90, width: 900, height: 600 }
      win.emit('resize')
      vi.advanceTimersByTime(SAVE_DELAY_MS - 1)
      expect(save).not.toHaveBeenCalled()
      vi.advanceTimersByTime(1)
      expect(save).toHaveBeenCalledOnce()
      expect(save.mock.calls[0]![0].bounds).toEqual(win.bounds)
      win.emit('move')
      win.emit('close')
      vi.runAllTimers()
      expect(save).toHaveBeenCalledTimes(2)
    })

    it('keeps the ordinary bounds while full screen', () => {
      const win = new FakeWindow()
      const save = vi.fn()
      trackWindowState(win, save, displayOf)
      win.bounds = { x: 0, y: 0, width: 1920, height: 1080 }
      win.setFullScreen(true)
      expect(save).toHaveBeenLastCalledWith({ maximized: false, fullScreen: true, ...at })
    })

    it('ignores damaged bounds and keeps the rest', () => {
      expect(WindowStateSchema.parse({ maximized: true, bounds: { x: 'a', y: 0, width: 5, height: 5 }, display: 3 })).toEqual({
        maximized: true,
        fullScreen: false
      })
      expect(WindowStateSchema.parse({ bounds: { x: 0, y: 0, width: 0, height: 5 } }).bounds).toBeUndefined()
      expect(WindowStateSchema.parse({ maximized: false, fullScreen: false, ...at })).toEqual({
        maximized: false,
        fullScreen: false,
        ...at
      })
    })
  })
})
