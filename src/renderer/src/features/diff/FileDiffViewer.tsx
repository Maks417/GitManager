import { useEffect, useRef, useState } from 'react'
import type React from 'react'
import type { DiffHunk, DiffResult } from '@shared/ipc'
import { SegmentedControl } from '../../components/ui'
import { MONACO_FONT_FAMILY } from '../../lib/copy'
import * as monaco from '../../lib/monaco-api'
import { syntaxLanguageFor } from '../../lib/syntax'
import { monacoThemeFor, useResolvedTheme } from '../../lib/theme'
import { useLatestRef } from '../../hooks/useLatestRef'
import { ignoredWhitespaceNote } from '../../logic/diff-notes'
import { disposeWhenDiffSettled, nextContentVersion } from '../../logic/monaco-lifecycle'
import { changeLines, changeToGoTo, type ChangeDirection, type ChangeOrigin, type DiffNavigation } from '../../logic/diff-navigation'
import { changeShortcut } from '../../logic/shortcuts'
import { useLayoutPrefsState } from '../../state/LayoutProvider'
import { colorDeletedLines } from './deleted-line-colors'
import { attachHunkActions, type HunkActionsOptions } from './hunk-actions'
import { ImageDiffView } from './ImageDiffView'
import { hasSummary, WholeFileSummary } from './WholeFileSummary'

interface Props {
  diff: DiffResult
  editorKey?: string
  /** Old and new text in two panes instead of one inline diff. */
  sideBySide: boolean
  /** Syntax colors for the file's language (plain text when off or the file is too large). */
  syntaxHighlighting: boolean
  /** Work-tree diffs: stage, unstage or discard single hunks and lines, when the diff has hunks. */
  hunkActions?: HunkActionsOptions
  /** The side of a work-tree diff, for what the summary of a submodule says. */
  workTreeSide?: 'staged' | 'unstaged'
  /** Shared with the buttons above the diff that go to its next and previous change. */
  navigation: DiffNavigation
}

const DIFF_OPTIONS: monaco.editor.IStandaloneDiffEditorConstructionOptions = {
  readOnly: true,
  // Side by side is the user's choice (inline is the default), so a narrow editor keeps both panes instead of
  // Monaco switching to inline below its 900px breakpoint.
  useInlineViewWhenSpaceIsLimited: false,
  // Revert / stage hunk actions cannot apply to a read-only diff. The gutter menu also re-reads its
  // context keys on a debounced change event that outlives the editor, throwing after disposal.
  renderGutterMenu: false,
  renderMarginRevertIcon: false,
  minimap: { enabled: false },
  scrollBeyondLastLine: false,
  fontSize: 12,
  fontFamily: MONACO_FONT_FAMILY,
  automaticLayout: true,
  renderValidationDecorations: 'off',
  quickSuggestions: false,
  suggestOnTriggerCharacters: false,
  folding: false,
  links: false
}

/** Shared Monaco diff viewer — uses locally bundled Monaco (see setupMonaco). */
export function FileDiffViewer({
  diff,
  editorKey,
  sideBySide,
  syntaxHighlighting,
  hunkActions,
  workTreeSide,
  navigation
}: Props): React.JSX.Element {
  const { diffWordWrap, diffIgnoreWhitespace } = useLayoutPrefsState()
  // New text mounts a new editor instead of editing its models: each editor then computes exactly one
  // diff, which is what lets teardown wait for it (see disposeWhenDiffSettled).
  const [shown, setShown] = useState(() => nextContentVersion(null, diff.oldText, diff.newText))
  const content = nextContentVersion(shown, diff.oldText, diff.newText)
  // Numbers the next text; React re-renders with it before anything is painted.
  if (content !== shown) setShown(content)
  // Text images (SVG) open as code; the choice stays while moving between files.
  const [textImageMode, setTextImageMode] = useState<'code' | 'preview'>('code')

  if (hasSummary(diff)) return <WholeFileSummary diff={diff} side={workTreeSide ?? null} />
  if (diff.binary) {
    if (diff.image) return <ImageDiffView image={diff.image} sideBySide={sideBySide} />
    return <div className="empty-state">Binary file — cannot display diff</div>
  }

  const viewKey = editorKey ?? diff.path
  const editor = (
    <DiffEditorHost
      // Ignoring whitespace needs another diff of the same texts, so it takes another editor as well.
      key={`${viewKey}:${content.version}:${diffIgnoreWhitespace}`}
      viewKey={viewKey}
      original={diff.oldText}
      modified={diff.newText}
      language={syntaxLanguageFor(
        diff.path,
        syntaxHighlighting,
        Math.max(diff.oldText.length, diff.newText.length)
      )}
      sideBySide={sideBySide}
      wordWrap={diffWordWrap}
      ignoreWhitespace={diffIgnoreWhitespace}
      hunks={diff.hunks?.hunks}
      hunkActions={hunkActions}
      navigation={navigation}
    />
  )
  if (!diff.image) return editor

  return (
    <div className="diff-with-preview">
      <div className="diff-preview-bar">
        <SegmentedControl
          ariaLabel="Show image as"
          value={textImageMode}
          onChange={setTextImageMode}
          options={[
            { value: 'code', label: 'Code', hint: 'Show the changes to the file’s text' },
            { value: 'preview', label: 'Preview', hint: 'Show the image before and after' }
          ]}
        />
      </div>
      <div className="diff-editor-slot">
        {textImageMode === 'preview' ? <ImageDiffView image={diff.image} sideBySide={sideBySide} /> : editor}
      </div>
    </div>
  )
}

/**
 * Where the last torn-down editor was scrolled. New text for the same file mounts a new editor (staging a hunk,
 * saving the file); it opens at this place instead of the top.
 */
let lastScroll: { viewKey: string; scrollTop: number; scrollLeft: number } | null = null

/**
 * Offers the editor's changes to the buttons above it once its diff has arrived. Monaco's own `goToDiff` is not
 * used: it skips a change on the first line, and stays stuck on lines removed at the end of the file.
 */
function attachChangeNavigation(editor: monaco.editor.IStandaloneDiffEditor, navigation: DiffNavigation): () => void {
  const modified = editor.getModifiedEditor()
  let last: { index: number; line: number } | null = null
  let detach: (() => void) | null = null

  const origin = (): ChangeOrigin => {
    const cursor = modified.getPosition()
    if (last && cursor?.lineNumber === last.line) return { index: last.index }
    // A new editor's cursor is at the very start, also when the editor opens further down.
    if (!cursor || (cursor.lineNumber === 1 && cursor.column === 1)) {
      return { topLine: modified.getVisibleRanges()[0]?.startLineNumber ?? 1 }
    }
    return { cursorLine: cursor.lineNumber }
  }

  const go = (direction: ChangeDirection): void => {
    const lineCount = modified.getModel()?.getLineCount() ?? 1
    const changes = (editor.getLineChanges() ?? []).map((change) => changeLines(change, lineCount))
    const index = changeToGoTo(changes.map((change) => change.start), direction, origin())
    if (index < 0) return
    const { start, end } = changes[index]!
    // Moving the cursor also moves the hunk toolbar of a work-tree diff to this change.
    modified.setPosition({ lineNumber: start, column: 1 })
    modified.revealRangeInCenter({ startLineNumber: start, startColumn: 1, endLineNumber: end, endColumn: 1 })
    last = { index, line: start }
  }

  const update = (): void => {
    const hasChanges = (editor.getLineChanges()?.length ?? 0) > 0
    if (hasChanges && !detach) detach = navigation.attach(go)
    if (!hasChanges && detach) {
      detach()
      detach = null
    }
  }
  const subscription = editor.onDidUpdateDiff(update)
  update()
  return () => {
    subscription.dispose()
    detach?.()
  }
}

function DiffEditorHost({
  viewKey,
  original,
  modified,
  language,
  sideBySide,
  wordWrap,
  ignoreWhitespace,
  hunks,
  hunkActions,
  navigation
}: {
  /** The file and side shown, without the text version. */
  viewKey: string
  original: string
  modified: string
  language: string
  sideBySide: boolean
  wordWrap: boolean
  /** Fixed for a mounted host, like the texts. */
  ignoreWhitespace: boolean
  /** Git's hunks, whitespace changes included. */
  hunks?: DiffHunk[]
  hunkActions?: HunkActionsOptions
  navigation: DiffNavigation
}): React.JSX.Element {
  const containerRef = useRef<HTMLDivElement>(null)
  const editorRef = useRef<monaco.editor.IStandaloneDiffEditor | null>(null)
  const modelsRef = useRef<monaco.editor.ITextModel[]>([])
  const theme = monacoThemeFor(useResolvedTheme())
  // Text is fixed for a mounted host (the parent re-keys it); language, layout and theme are applied to
  // the live editor by the effects below, so switching syntax colors keeps the diff and its scroll position.
  const [initial] = useState(() => ({
    viewKey,
    original,
    modified,
    language,
    sideBySide,
    wordWrap,
    ignoreWhitespace,
    theme
  }))
  /** Changes the editor shows, once it has compared the texts. */
  const [shownChanges, setShownChanges] = useState<number | null>(null)

  useEffect(() => {
    const container = containerRef.current
    if (!container) return
    // Monaco renders into an element of its own, so the page can drop a torn-down editor at once while
    // it waits for its diff to arrive.
    const host = document.createElement('div')
    host.className = 'monaco-fill'
    container.appendChild(host)

    const originalModel = monaco.editor.createModel(initial.original, initial.language)
    const modifiedModel = monaco.editor.createModel(initial.modified, initial.language)
    const editor = monaco.editor.createDiffEditor(host, {
      ...DIFF_OPTIONS,
      renderSideBySide: initial.sideBySide,
      wordWrap: initial.wordWrap ? 'on' : 'off',
      // Always set: Monaco's own default hides these changes. Git counts them, and the hunk actions work on
      // Git's hunks.
      ignoreTrimWhitespace: initial.ignoreWhitespace,
      theme: initial.theme
    })
    const counted = editor.onDidUpdateDiff(() => setShownChanges(editor.getLineChanges()?.length ?? null))
    editor.setModel({ original: originalModel, modified: modifiedModel })
    const stopColoring = colorDeletedLines(editor, originalModel)
    editorRef.current = editor
    modelsRef.current = [originalModel, modifiedModel]

    // Restored once the diff is computed: an inline diff's deleted lines change the scroll height.
    const saved = lastScroll?.viewKey === initial.viewKey ? lastScroll : null
    lastScroll = null
    const restore = saved
      ? editor.onDidUpdateDiff(() => {
          restore?.dispose()
          editor.getModifiedEditor().setScrollPosition({ scrollTop: saved.scrollTop, scrollLeft: saved.scrollLeft })
        })
      : null

    return () => {
      counted.dispose()
      stopColoring()
      restore?.dispose()
      const view = editor.getModifiedEditor()
      lastScroll = { viewKey: initial.viewKey, scrollTop: view.getScrollTop(), scrollLeft: view.getScrollLeft() }
      editorRef.current = null
      modelsRef.current = []
      host.remove()
      disposeWhenDiffSettled(editor, [originalModel, modifiedModel])
    }
  }, [initial])

  useEffect(() => {
    editorRef.current?.updateOptions({ renderSideBySide: sideBySide })
  }, [sideBySide])

  useEffect(() => {
    editorRef.current?.updateOptions({ wordWrap: wordWrap ? 'on' : 'off' })
  }, [wordWrap])

  // The latest side and callback, without re-creating the toolbar when only they change.
  const hunkActionsRef = useLatestRef(hunkActions)
  // Git's hunks also hold the whitespace changes the editor does not show while they are ignored: staging one
  // would stage lines nobody sees, so there are no hunk actions then (the note says so).
  const hasHunkActions = Boolean(hunkActions) && !ignoreWhitespace
  useEffect(() => {
    const editor = editorRef.current
    if (!editor || !hunks || hunks.length === 0 || !hasHunkActions) return
    return attachHunkActions(editor, hunks, () => hunkActionsRef.current as HunkActionsOptions)
  }, [hunks, hasHunkActions, hunkActionsRef])

  useEffect(() => {
    const editor = editorRef.current
    if (!editor) return
    return attachChangeNavigation(editor, navigation)
  }, [navigation])

  useEffect(() => {
    for (const model of modelsRef.current) monaco.editor.setModelLanguage(model, language)
  }, [language])

  useEffect(() => {
    monaco.editor.setTheme(theme)
  }, [theme])

  const note = ignoreWhitespace
    ? ignoredWhitespaceNote({ original, modified, shownChanges, hasHunkActions: Boolean(hunks?.length) })
    : null

  return (
    <div className="diff-with-note">
      {note && (
        <p className="diff-note muted text-sm" role="status">
          {note}
        </p>
      )}
      <div className="diff-editor-slot">
        <div
          ref={containerRef}
          className="monaco-fill"
          // Before Monaco, which moves lines with these keys, sees them.
          onKeyDownCapture={(e) => {
            const direction = changeShortcut(e)
            if (!direction) return
            e.preventDefault()
            e.stopPropagation()
            navigation.go(direction)
          }}
        />
      </div>
    </div>
  )
}
