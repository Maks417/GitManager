import { useEffect, useEffectEvent, useRef } from 'react'
import { applyRegionResolution, resolutionText, type ConflictRegion, type RegionAnchor, type RegionChoice } from '@merge-core/conflict'
import * as monaco from '../../lib/monaco-api'
import type { EditableSides } from '../../logic/merge-bom'
import { regionEdit } from '../../logic/merge-regions'
import { live, type PaneEditors } from './usePaneEditors'

interface NavigationOptions extends Pick<PaneEditors, 'editors' | 'mounts'> {
  fileKey: string | null
  sides: EditableSides | null
  result: string
  setResult: (text: string) => void
  regions: ConflictRegion[]
  anchors: RegionAnchor[]
  activeIndex: number
  setActiveIndex: (index: number) => void
  syncScroll: boolean
}

interface ConflictNavigation {
  /** Makes conflict `index` the active one and shows it; past either end it wraps around. */
  goToConflict: (index: number) => void
  acceptRegion: (choice: RegionChoice) => void
  /** Shows the active conflict once the text set next is parsed. */
  revealAfterNextEdit: () => void
}

/** Moves between the conflicts of the open file, and resolves one in the result editor. */
export function useConflictNavigation({
  editors,
  mounts,
  fileKey,
  sides,
  result,
  setResult,
  regions,
  anchors,
  activeIndex,
  setActiveIndex,
  syncScroll
}: NavigationOptions): ConflictNavigation {
  /** Scroll every pane to conflict `index` and put the cursor in it. */
  const revealConflict = (index: number): void => {
    const region = regions[index]
    const resultEditor = live(editors.current.result)
    if (!region || !resultEditor) return
    resultEditor.setPosition({ lineNumber: region.startLine + 1, column: 1 })
    resultEditor.revealLineInCenterIfOutsideViewport(region.startLine + 1)
    // With scrolling linked the sides follow the result; otherwise each shows its own block.
    if (syncScroll) return
    live(editors.current.ours)?.revealLineInCenterIfOutsideViewport(anchors[index]?.ours.start ?? 1)
    live(editors.current.theirs)?.revealLineInCenterIfOutsideViewport(anchors[index]?.theirs.start ?? 1)
  }

  const goToConflict = (index: number): void => {
    if (regions.length === 0) return
    const wrapped = (index + regions.length) % regions.length
    setActiveIndex(wrapped)
    revealConflict(wrapped)
    live(editors.current.result)?.focus()
  }

  /** Set by a resolution: once the text is parsed again, show the conflict that took its place. */
  const revealAfterEdit = useRef(false)

  const acceptRegion = (choice: RegionChoice, index = activeIndex): void => {
    const region = regions[index]
    if (!region) return
    const editor = live(editors.current.result)
    const model = editor?.getModel()
    if (!editor || !model) {
      setResult(applyRegionResolution(result, region, choice).text)
      return
    }
    const text = resolutionText(region, choice).split('\n').join(model.getEOL())
    // One undo step per resolution, which keeps the cursor and the scroll position.
    editor.pushUndoStop()
    editor.executeEdits('merge-editor', [regionEdit(model, region, text)])
    editor.pushUndoStop()
    setActiveIndex(index)
    revealAfterEdit.current = true
  }

  const revealActive = useEffectEvent(() => {
    if (activeIndex >= 0) revealConflict(activeIndex)
  })
  useEffect(() => {
    if (!revealAfterEdit.current) return
    revealAfterEdit.current = false
    revealActive()
  }, [regions])
  const revealAfterNextEdit = (): void => {
    revealAfterEdit.current = true
  }

  // Jump to the first conflict once a file is shown.
  const revealedFor = useRef<string | null>(null)
  useEffect(() => {
    const editor = live(editors.current.result)
    if (!sides || !fileKey || revealedFor.current === fileKey || !editor) return
    revealedFor.current = fileKey
    // A just-mounted editor may not have its height yet; every line would count as off screen and be scrolled to.
    if (editor.getLayoutInfo().height >= 3 * editor.getOption(monaco.editor.EditorOption.lineHeight)) {
      revealActive()
      return
    }
    let revealed = false
    const layout = editor.onDidLayoutChange(() => {
      layout.dispose()
      revealed = true
      revealActive()
    })
    return () => {
      layout.dispose()
      // Another editor mounted first: the next run waits for the layout again.
      if (!revealed && revealedFor.current === fileKey) revealedFor.current = null
    }
  }, [sides, fileKey, mounts, editors])

  return { goToConflict, acceptRegion, revealAfterNextEdit }
}
