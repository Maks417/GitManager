import { describe, expect, it } from 'vitest'
import { defaultWindowSize, fitWindowBounds, WINDOW_MIN, type DisplayArea } from '../src/main/window-bounds'

const area = (id: number, x: number, y: number, width: number, height: number): DisplayArea => ({
  id,
  workArea: { x, y, width, height }
})
const MAIN = area(1, 0, 0, 1920, 1040)
const RIGHT = area(2, 1920, 0, 2560, 1400)
const LEFT_UPPER = area(3, -1600, -900, 1600, 860)

describe('fitWindowBounds', () => {
  it('keeps bounds that are fully visible, on any display', () => {
    const onMain = { x: 100, y: 50, width: 1200, height: 800 }
    expect(fitWindowBounds(onMain, MAIN, [MAIN, RIGHT])).toEqual(onMain)
    const onRight = { x: 2000, y: 100, width: 2000, height: 1200 }
    expect(fitWindowBounds(onRight, RIGHT, [MAIN, RIGHT])).toEqual(onRight)
  })

  it('keeps negative coordinates on a monitor to the left and above', () => {
    const bounds = { x: -1500, y: -880, width: 1200, height: 800 }
    expect(fitWindowBounds(bounds, LEFT_UPPER, [MAIN, LEFT_UPPER])).toEqual(bounds)
  })

  it('keeps a window that spans two displays', () => {
    const bounds = { x: 1500, y: 100, width: 1200, height: 800 }
    expect(fitWindowBounds(bounds, RIGHT, [MAIN, RIGHT])).toEqual(bounds)
  })

  it('keeps a window snapped to an edge, whose invisible border sticks out', () => {
    const bounds = { x: -7, y: 0, width: 974, height: 1047 }
    expect(fitWindowBounds(bounds, MAIN, [MAIN])).toEqual(bounds)
  })

  it('moves a window whose display is gone into the nearest work area', () => {
    const bounds = { x: 2400, y: 200, width: 1200, height: 800 }
    expect(fitWindowBounds(bounds, RIGHT, [MAIN])).toEqual({ x: 720, y: 200, width: 1200, height: 800 })
    expect(fitWindowBounds(bounds, RIGHT, [LEFT_UPPER, MAIN])).toEqual({ x: 720, y: 200, width: 1200, height: 800 })
    const left = { x: -1500, y: -880, width: 1200, height: 800 }
    expect(fitWindowBounds(left, LEFT_UPPER, [MAIN])).toEqual({ x: 0, y: 0, width: 1200, height: 800 })
  })

  it('brings bounds that are partly off-screen back in, without resizing', () => {
    expect(fitWindowBounds({ x: 1500, y: 700, width: 1000, height: 700 }, MAIN, [MAIN])).toEqual({
      x: 920,
      y: 340,
      width: 1000,
      height: 700
    })
    // The title bar above the top edge could not be dragged.
    expect(fitWindowBounds({ x: 100, y: -20, width: 1000, height: 700 }, MAIN, [MAIN]).y).toBe(0)
  })

  it('shrinks bounds larger than the work area', () => {
    expect(fitWindowBounds({ x: 50, y: 50, width: 2500, height: 1300 }, RIGHT, [MAIN])).toEqual(MAIN.workArea)
  })

  it('follows a display after a scale change gives it a smaller work area', () => {
    // 100 % → 150 %: 1920×1040 becomes 1280×693.
    const scaled = area(1, 0, 0, 1280, 693)
    expect(fitWindowBounds({ x: 300, y: 100, width: 1200, height: 800 }, MAIN, [scaled])).toEqual({
      x: 80,
      y: 0,
      width: 1200,
      height: 693
    })
  })

  it('moves along with a display whose place changed, e.g. as its neighbour was scaled', () => {
    const moved = area(2, 1280, 0, 2560, 1400)
    expect(fitWindowBounds({ x: 2020, y: 100, width: 1200, height: 800 }, RIGHT, [area(1, 0, 0, 1280, 693), moved])).toEqual({
      x: 1380,
      y: 100,
      width: 1200,
      height: 800
    })
  })

  it('never goes below the minimum, even on a tiny work area', () => {
    expect(fitWindowBounds({ x: 10, y: 10, width: 300, height: 200 }, MAIN, [MAIN])).toEqual({ x: 10, y: 10, ...WINDOW_MIN })
    expect(fitWindowBounds({ x: 10, y: 10, width: 900, height: 700 }, MAIN, [area(1, 0, 0, 640, 400)])).toEqual({
      x: 0,
      y: 0,
      ...WINDOW_MIN
    })
  })

  it('works without a saved display or any display', () => {
    const bounds = { x: 5000, y: 10, width: 900, height: 700 }
    expect(fitWindowBounds(bounds, undefined, [MAIN]).x).toBe(1020)
    expect(fitWindowBounds(bounds, undefined, [])).toEqual(bounds)
  })
})

describe('defaultWindowSize', () => {
  it('is 1440×900 within the work area and the minimum', () => {
    expect(defaultWindowSize({ width: 1920, height: 1040 })).toEqual({ width: 1440, height: 900 })
    expect(defaultWindowSize({ width: 1366, height: 728 })).toEqual({ width: 1366, height: 728 })
    expect(defaultWindowSize({ width: 640, height: 400 })).toEqual(WINDOW_MIN)
  })
})
