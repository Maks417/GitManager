import { useEffect, useEffectEvent, useMemo } from 'react'
import type { ConflictRegion, RegionAnchor } from '@merge-core/conflict'
import * as monaco from '../../lib/monaco-api'
import type { EditableSides } from '../../logic/merge-bom'
import { countLines } from '../../logic/merge-regions'
import { baseLinePairs, mapLine, sideLinePairs } from '../../logic/merge-scroll'
import { live, type Pane, type PaneEditors } from './usePaneEditors'

interface LinkedScrollOptions extends Pick<PaneEditors, 'editors' | 'mounts'> {
  sides: EditableSides | null
  result: string
  regions: ConflictRegion[]
  anchors: RegionAnchor[]
  syncScroll: boolean
  showBase: boolean
}

/** Scrolls the panes together while `syncScroll` is on. */
export function useLinkedScroll({
  editors,
  mounts,
  sides,
  result,
  regions,
  anchors,
  syncScroll,
  showBase
}: LinkedScrollOptions): void {
  // Lines that face each other across the panes, for scrolling them together.
  const resultLineCount = useMemo(() => countLines(result), [result])
  const sideLineCounts = useMemo(
    () => ({
      ours: countLines(sides?.ours ?? ''),
      theirs: countLines(sides?.theirs ?? ''),
      base: countLines(sides?.base ?? '')
    }),
    [sides]
  )
  const pairs = useMemo(
    () => ({
      ours: sideLinePairs(regions, anchors, 'ours', resultLineCount, sideLineCounts.ours),
      theirs: sideLinePairs(regions, anchors, 'theirs', resultLineCount, sideLineCounts.theirs),
      oursBase: baseLinePairs(sides?.oursChanges ?? [], sideLineCounts.ours, sideLineCounts.base)
    }),
    [regions, anchors, resultLineCount, sideLineCounts, sides]
  )

  /** The result line shown next to `line` of `pane`, and back. */
  const toResult = (pane: Pane, line: number): number => {
    if (pane === 'result') return line
    if (pane === 'base') return mapLine(pairs.ours, mapLine(pairs.oursBase, line, true), true)
    return mapLine(pane === 'ours' ? pairs.ours : pairs.theirs, line, true)
  }
  const fromResult = (pane: Pane, line: number): number => {
    if (pane === 'result') return line
    if (pane === 'base') return mapLine(pairs.oursBase, mapLine(pairs.ours, line))
    return mapLine(pane === 'ours' ? pairs.ours : pairs.theirs, line)
  }

  // Scrolling one pane scrolls the others to the lines that face its top line. (Lining up the middle lines would
  // push a file shorter than its pane down.)
  const followScroll = useEffectEvent((source: Pane) => {
    const from = live(editors.current[source])
    if (!from) return
    const lineHeight = from.getOption(monaco.editor.EditorOption.lineHeight)
    const resultLine = toResult(source, from.getScrollTop() / lineHeight + 1)
    for (const pane of ['ours', 'base', 'result', 'theirs'] as const) {
      const to = pane === source ? null : live(editors.current[pane])
      if (to) to.setScrollTop(Math.max(0, (fromResult(pane, resultLine) - 1) * lineHeight))
    }
  })
  useEffect(() => {
    if (!syncScroll) return
    let following = false
    const subscriptions = (['ours', 'base', 'result', 'theirs'] as const).flatMap((pane) => {
      const editor = live(editors.current[pane])
      if (!editor) return []
      return [
        editor.onDidScrollChange((e) => {
          // The panes this scroll moves report scrolls of their own, synchronously; those must not lead.
          if (!e.scrollTopChanged || following) return
          following = true
          try {
            followScroll(pane)
          } finally {
            following = false
          }
        })
      ]
    })
    // A pane that just mounted, or scrolling that was just linked again, starts lined up with the result.
    following = true
    try {
      followScroll('result')
    } finally {
      following = false
    }
    return () => subscriptions.forEach((s) => s.dispose())
  }, [syncScroll, showBase, mounts, editors])
}
