import type React from 'react'
import { ChevronDown, ChevronUp, Columns3, FileDiff, Info, LayoutPanelTop, Link2, RotateCcw } from 'lucide-react'
import type { RegionChoice } from '@merge-core/conflict'
import { IconButton, SegmentedControl } from '../../components/ui'
import { tooLargeToHighlight } from '../../logic/syntax-language'
import { useLayoutPrefsState } from '../../state/LayoutProvider'
import { SyntaxHighlightToggle } from '../diff/SyntaxHighlightToggle'

interface MergeToolbarProps {
  /** Without text to edit only the help is left. */
  textEditable: boolean
  conflictCount: number
  activeIndex: number
  dirty: boolean
  longestSide: number
  hasBase: boolean
  showBase: boolean
  syncScroll: boolean
  onGoToConflict: (index: number) => void
  onAccept: (choice: RegionChoice) => void
  onStartOver: () => void
  onShowBase: (show: boolean) => void
  onSyncScroll: (sync: boolean) => void
}

/** Conflict navigation and resolutions on the left, how the panes look on the right. */
export function MergeToolbar({
  textEditable,
  conflictCount,
  activeIndex,
  dirty,
  longestSide,
  hasBase,
  showBase,
  syncScroll,
  onGoToConflict,
  onAccept,
  onStartOver,
  onShowBase,
  onSyncScroll
}: MergeToolbarProps): React.JSX.Element {
  const { syntaxHighlighting, mergeEditorLayout, setMergeEditorLayout } = useLayoutPrefsState()
  return (
    <div className="merge-toolbar">
      {textEditable && (
        <>
          <div className="merge-nav" role="group" aria-label="Conflicts">
            <IconButton
              label="Previous conflict"
              hint="Previous conflict (Shift+F7)"
              disabled={conflictCount === 0}
              onClick={() => onGoToConflict(activeIndex - 1)}
            >
              <ChevronUp size={14} strokeWidth={1.75} />
            </IconButton>
            <span className="merge-nav-status" aria-live="polite">
              {conflictCount > 0 ? `Conflict ${activeIndex + 1} of ${conflictCount}` : 'No conflicts left'}
            </span>
            <IconButton
              label="Next conflict"
              hint="Next conflict (F7)"
              disabled={conflictCount === 0}
              onClick={() => onGoToConflict(activeIndex + 1)}
            >
              <ChevronDown size={14} strokeWidth={1.75} />
            </IconButton>
          </div>
          <button disabled={conflictCount === 0} onClick={() => onAccept('ours')}>
            Accept ours
          </button>
          <button disabled={conflictCount === 0} onClick={() => onAccept('theirs')}>
            Accept theirs
          </button>
          <button disabled={conflictCount === 0} onClick={() => onAccept('both')}>
            Accept both
          </button>
          <IconButton
            label="Start over"
            hint="Start over from Git's merge"
            disabled={!dirty}
            onClick={onStartOver}
          >
            <RotateCcw size={14} strokeWidth={1.75} />
          </IconButton>
        </>
      )}
      <div className="spacer" />
      {textEditable && (
        <>
          {syntaxHighlighting && tooLargeToHighlight(longestSide) && (
            <span className="muted">Too large for syntax colors</span>
          )}
          <SegmentedControl
            ariaLabel="Pane layout"
            value={mergeEditorLayout}
            onChange={setMergeEditorLayout}
            options={[
              {
                value: 'columns',
                label: 'Columns',
                hint: 'Ours, result and theirs side by side',
                icon: <Columns3 size={14} strokeWidth={1.75} />
              },
              {
                value: 'stacked',
                label: 'Stacked',
                hint: 'Ours and theirs above the result',
                icon: <LayoutPanelTop size={14} strokeWidth={1.75} />
              }
            ]}
          />
          <IconButton
            label="Base"
            hint={showBase ? 'Hide the common ancestor' : 'Show the common ancestor (base)'}
            className="toggle-btn"
            aria-pressed={showBase}
            disabled={!hasBase}
            onClick={() => onShowBase(!showBase)}
          >
            <FileDiff size={14} strokeWidth={1.75} />
          </IconButton>
          <IconButton
            label="Scroll together"
            hint={syncScroll ? 'Panes scroll together' : 'Panes scroll on their own'}
            className="toggle-btn"
            aria-pressed={syncScroll}
            onClick={() => onSyncScroll(!syncScroll)}
          >
            <Link2 size={14} strokeWidth={1.75} />
          </IconButton>
          <SyntaxHighlightToggle />
        </>
      )}
      <IconButton
        label="How this works"
        className="has-hint-end"
        hint="The result starts from Git's merge: changes that don't overlap are already combined, and markers remain only where both sides changed the same lines. Colored lines in ours and theirs are what each side changed."
      >
        <Info size={14} strokeWidth={1.75} />
      </IconButton>
    </div>
  )
}
