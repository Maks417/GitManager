import { useMemo } from 'react'
import type React from 'react'
import Editor from '@monaco-editor/react'
import type { ConflictFile } from '@shared/ipc'
import { parseConflictMarkers, type ConflictRegion } from '@merge-core/conflict'
import { MONACO_FONT_FAMILY } from '../../lib/copy'
import type * as monaco from '../../lib/monaco-api'
import { syntaxLanguageFor } from '../../lib/syntax'
import { monacoThemeFor, useResolvedTheme } from '../../lib/theme'
import type { EditableSides } from '../../logic/merge-bom'
import { wholeSideNote } from '../../logic/whole-file-summary'
import { useLayoutPrefsState } from '../../state/LayoutProvider'
import type { Pane, PaneEditors } from './usePaneEditors'

interface MergePanesProps extends Pick<PaneEditors, 'onEditorMount'> {
  activePath: string | null
  activeFile: ConflictFile | undefined
  sides: EditableSides | null
  textEditable: boolean
  longestSide: number
  result: string
  setResult: (text: string) => void
  dirty: boolean
  regions: ConflictRegion[]
  showBase: boolean
  rebaseInProgress: boolean
}

/** Ours, theirs, the result and, when asked for, the base: one editor each. */
export function MergePanes({
  activePath,
  activeFile,
  sides,
  textEditable,
  longestSide,
  result,
  setResult,
  dirty,
  regions,
  showBase,
  rebaseInProgress,
  onEditorMount
}: MergePanesProps): React.JSX.Element {
  const theme = useResolvedTheme()
  const monacoTheme = monacoThemeFor(theme)
  const { syntaxHighlighting, mergeEditorLayout } = useLayoutPrefsState()
  const language = activePath ? syntaxLanguageFor(activePath, syntaxHighlighting, longestSide) : 'plaintext'
  // Labels as Git wrote them (`HEAD`, the merged branch); they stay after every conflict is resolved.
  const gitRegions = useMemo(() => parseConflictMarkers(sides?.result ?? ''), [sides])
  const oursLabel = gitRegions[0]?.oursLabel ?? ''
  const theirsLabel = gitRegions[0]?.theirsLabel ?? ''

  const editorOpts: monaco.editor.IStandaloneEditorConstructionOptions = {
    minimap: { enabled: false },
    fontSize: 12,
    fontFamily: MONACO_FONT_FAMILY,
    automaticLayout: true,
    // Decorations fill the narrow strip beside the line numbers.
    lineDecorationsWidth: 6,
    overviewRulerLanes: 3
  }
  const readOnlyOpts = { ...editorOpts, readOnly: true }

  const rebaseHint = rebaseInProgress
    ? 'During a rebase, ours is the branch being rebased onto and theirs is your commit being replayed.'
    : undefined
  const paneHead = (pane: Pane, title: string, label: string, extra?: React.ReactNode): React.JSX.Element => (
    <div className="merge-pane-head" title={pane === 'ours' || pane === 'theirs' ? rebaseHint : undefined}>
      <span className={`merge-swatch merge-swatch-${pane}`} aria-hidden />
      <strong>{title}</strong>
      {label && <span className="muted cell-ellipsis">{label}</span>}
      {extra}
    </div>
  )

  return (
    <div className={`merge-editors ${mergeEditorLayout}${showBase && activeFile?.hasBase ? ' with-base' : ''}`}>
      {/* Editors mount with the file's text, never empty: Monaco takes a model's line ending from its first text. */}
      {!sides ? (
        <div className="empty-state" style={{ gridColumn: '1 / -1', gridRow: '1 / -1' }}>
          {activePath ? 'Loading…' : ''}
        </div>
      ) : !textEditable ? (
        <div className="empty-state" style={{ gridColumn: '1 / -1', gridRow: '1 / -1' }}>
          {sides.submodule || sides.lfs ? (
            <p>{wholeSideNote(sides)}</p>
          ) : sides.binary
            ? 'Binary file — it can’t be edited here. Take ours or theirs.'
            : sides.tooLarge
              ? 'This file is too large to edit here. Take ours or theirs.'
              : 'This file is not UTF-8 text, so it can’t be edited here. Take ours or theirs.'}
        </div>
      ) : (
        <>
          <div className="merge-pane" style={{ gridArea: 'ours' }}>
            {paneHead('ours', 'Ours', oursLabel, <ChangeCount count={sides?.oursChanges.length} />)}
            <Editor
              key={`ours:${activePath}`}
              height="100%"
              theme={monacoTheme}
              language={language}
              value={sides?.ours || ''}
              onMount={(editor) => onEditorMount('ours', editor)}
              options={readOnlyOpts}
            />
          </div>
          {showBase && activeFile?.hasBase && (
            <div className="merge-pane" style={{ gridArea: 'base' }}>
              {paneHead('base', 'Base', 'common ancestor')}
              <Editor
                key={`base:${activePath}`}
                height="100%"
                theme={monacoTheme}
                language={language}
                value={sides?.base || ''}
                onMount={(editor) => onEditorMount('base', editor)}
                options={readOnlyOpts}
              />
            </div>
          )}
          <div className="merge-pane" style={{ gridArea: 'result' }}>
            {paneHead(
              'result',
              'Result',
              '',
              <>
                {sides && (
                  <span className={regions.length > 0 ? 'merge-pane-state unresolved' : 'merge-pane-state'}>
                    {regions.length > 0
                      ? `${regions.length} conflict${regions.length === 1 ? '' : 's'} left`
                      : 'All conflicts resolved'}
                  </span>
                )}
                {dirty && <span className="muted">· edited</span>}
              </>
            )}
            <Editor
              key={`result:${activePath}`}
              height="100%"
              theme={monacoTheme}
              language={language}
              value={result}
              onChange={(v) => setResult(v ?? '')}
              onMount={(editor) => onEditorMount('result', editor)}
              options={editorOpts}
            />
          </div>
          <div className="merge-pane" style={{ gridArea: 'theirs' }}>
            {paneHead('theirs', 'Theirs', theirsLabel, <ChangeCount count={sides?.theirsChanges.length} />)}
            <Editor
              key={`theirs:${activePath}`}
              height="100%"
              theme={monacoTheme}
              language={language}
              value={sides?.theirs || ''}
              onMount={(editor) => onEditorMount('theirs', editor)}
              options={readOnlyOpts}
            />
          </div>
        </>
      )}
    </div>
  )
}

function ChangeCount({ count }: { count: number | undefined }): React.JSX.Element | null {
  if (!count) return null
  return (
    <span className="muted merge-pane-changes">
      {count} change{count === 1 ? '' : 's'} from base
    </span>
  )
}
