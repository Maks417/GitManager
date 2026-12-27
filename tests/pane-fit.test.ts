import { describe, expect, it } from 'vitest'
import { LAYOUT_DEFAULTS } from '@shared/layout-defaults'
import { fitPanes, NARROW_WINDOW, type PaneSizes } from '../src/renderer/src/logic/pane-fit'

const at = (windowWidth: number, windowHeight: number, sizes: Partial<PaneSizes> = {}): PaneSizes => ({
  windowWidth,
  windowHeight,
  dock: 'bottom',
  sidebarCollapsed: false,
  sidebarWidth: LAYOUT_DEFAULTS.sidebarWidth,
  detailWidth: LAYOUT_DEFAULTS.detailWidth,
  inspectorHeight: LAYOUT_DEFAULTS.inspectorHeight,
  inspectorFilesWidth: LAYOUT_DEFAULTS.inspectorFilesWidth,
  changesFilesWidth: LAYOUT_DEFAULTS.changesFilesWidth,
  ...sizes
})
/** Inner size of the smallest window on Windows, with its frame and menu bar taken off. */
const SMALLEST = [744, 461] as const

describe('fitPanes', () => {
  it('shows widths exactly as saved from 1400 px up', () => {
    const wide = { sidebarWidth: 480, detailWidth: 900, inspectorFilesWidth: 480, changesFilesWidth: 560, dock: 'right' as const }
    const fit = fitPanes(at(NARROW_WINDOW, 860, wide))
    expect(fit.narrow).toBe(false)
    expect([fit.sidebar.size, fit.detail.size, fit.inspectorFiles.size, fit.changesFiles.size]).toEqual([480, 900, 480, 560])
    expect(fit.detail.max).toBe(840)
    expect(fit.inspector).toEqual({ size: 320, max: 602 })
  })

  it('keeps the default sizes where they fit', () => {
    const fit = fitPanes(at(1100, 700, { dock: 'right' }))
    expect(fit.sidebar.size).toBe(200)
    expect(fit.detail.size).toBe(480)
    expect(fit.changesFiles.size).toBe(300)
    expect(fit.inspector.size).toBe(320)
  })

  it('leaves the commit list room beside an inspector docked right', () => {
    for (const width of [744, 760, 900, 1100, 1399]) {
      for (const sidebarWidth of [140, 200, 480]) {
        for (const detailWidth of [280, 480, 900]) {
          const fit = fitPanes(at(width, 700, { dock: 'right', sidebarWidth, detailWidth }))
          expect(width - fit.sidebar.size - fit.detail.size).toBeGreaterThanOrEqual(300)
          expect(fit.sidebar.size).toBeGreaterThanOrEqual(140)
          expect(fit.detail.size).toBeGreaterThanOrEqual(280)
        }
      }
    }
  })

  it('shares the smallest window between the sidebar, the file list and the diff', () => {
    const fit = fitPanes(at(...SMALLEST, { sidebarWidth: 480, changesFilesWidth: 560, inspectorFilesWidth: 480 }))
    expect(fit.sidebar).toEqual({ size: 224, max: 224 })
    expect(fit.changesFiles.size).toBe(234)
    expect(744 - 224 - 234 - 6).toBe(280)
    expect(fit.inspectorFiles.size).toBe(234)
  })

  it('gives the room of a collapsed sidebar to the panes', () => {
    const open = fitPanes(at(...SMALLEST, { changesFilesWidth: 560 }))
    const collapsed = fitPanes(at(...SMALLEST, { changesFilesWidth: 560, sidebarCollapsed: true }))
    expect(collapsed.changesFiles.size).toBe(open.changesFiles.size + 200 - 52)
  })

  it('leaves the commit list height above an inspector docked at the bottom', () => {
    expect(fitPanes(at(...SMALLEST)).inspector).toEqual({ size: 243, max: 243 })
    expect(fitPanes(at(1500, 300)).inspector.size).toBe(180)
    expect(fitPanes(at(1500, 700, { inspectorHeight: 900 })).inspector.size).toBe(482)
  })

  it('never shows a size its splitter could not set in a narrow window', () => {
    for (const width of [744, 900, 1100, 1399]) {
      const fit = fitPanes(at(width, 461, { sidebarWidth: 480, detailWidth: 900, changesFilesWidth: 560, inspectorFilesWidth: 480 }))
      for (const { size, max } of [fit.sidebar, fit.detail, fit.inspectorFiles, fit.changesFiles]) {
        expect(size).toBeLessThanOrEqual(max)
      }
    }
  })
})
