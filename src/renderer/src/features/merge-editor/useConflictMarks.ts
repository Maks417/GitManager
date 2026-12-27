import { useEffect, useEffectEvent, useRef } from 'react'
import type { ConflictRegion, RegionAnchor, RegionChoice } from '@merge-core/conflict'
import type { EditableSides } from '../../logic/merge-bom'
import { regionAt } from '../../logic/merge-regions'
import { attachConflictActions } from './merge-conflict-actions'
import { baseDecorations, resultDecorations, sideDecorations } from './merge-decorations'
import { live, type PaneEditors } from './usePaneEditors'

interface MarksOptions extends Pick<PaneEditors, 'editors' | 'mounts'> {
  sides: EditableSides | null
  regions: ConflictRegion[]
  anchors: RegionAnchor[]
  activeIndex: number
  activeRegion: ConflictRegion | null
  setActiveIndex: (index: number) => void
  acceptRegion: (choice: RegionChoice) => void
  showBase: boolean
}

/** What the editors show of the conflicts: colors in every pane, and the toolbar at the active conflict. */
export function useConflictMarks({
  editors,
  mounts,
  sides,
  regions,
  anchors,
  activeIndex,
  activeRegion,
  setActiveIndex,
  acceptRegion,
  showBase
}: MarksOptions): void {
  // Colors: conflicts in the result, each side's changes and conflicting blocks, and what the sides replaced in base.
  useEffect(() => {
    const editor = live(editors.current.result)
    if (!editor) return
    const collection = editor.createDecorationsCollection(resultDecorations(regions, activeRegion?.id ?? null))
    return () => collection.clear()
  }, [regions, activeRegion, mounts, editors])

  useEffect(() => {
    if (!sides) return
    const collections = (['ours', 'theirs'] as const).flatMap((side) => {
      const editor = live(editors.current[side])
      if (!editor) return []
      const changes = side === 'ours' ? sides.oursChanges : sides.theirsChanges
      const lineCount = editor.getModel()?.getLineCount() ?? 0
      return [editor.createDecorationsCollection(sideDecorations(side, lineCount, changes, anchors, activeIndex))]
    })
    return () => collections.forEach((c) => c.clear())
  }, [sides, anchors, activeIndex, mounts, editors])

  useEffect(() => {
    const editor = live(editors.current.base)
    if (!sides || !editor || !showBase) return
    const lineCount = editor.getModel()?.getLineCount() ?? 0
    const collection = editor.createDecorationsCollection(baseDecorations(lineCount, sides.oursChanges, sides.theirsChanges))
    return () => collection.clear()
  }, [sides, showBase, mounts, editors])

  // The toolbar at the active conflict, and the conflict under the cursor or the pointer becoming the active one.
  const conflictActions = useRef<ReturnType<typeof attachConflictActions> | null>(null)
  const activeRegionNow = useEffectEvent(() => activeRegion)
  const acceptFromToolbar = useEffectEvent((choice: RegionChoice) => acceptRegion(choice))
  const activateLine = useEffectEvent((line: number) => {
    const index = regionAt(regions, line)
    if (index >= 0 && index !== activeIndex) setActiveIndex(index)
  })
  useEffect(() => {
    const editor = live(editors.current.result)
    if (!editor) return
    const actions = attachConflictActions(editor, {
      region: () => activeRegionNow(),
      accept: (choice) => acceptFromToolbar(choice),
      hover: (line) => activateLine(line)
    })
    conflictActions.current = actions
    const cursor = editor.onDidChangeCursorPosition((e) => activateLine(e.position.lineNumber - 1))
    return () => {
      cursor.dispose()
      actions.dispose()
      conflictActions.current = null
    }
  }, [mounts, editors])
  useEffect(() => {
    conflictActions.current?.update()
  }, [activeRegion, mounts])
}
