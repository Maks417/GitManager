import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type React from 'react'
import { ChevronDown, ChevronRight, Minus, Plus, Undo2 } from 'lucide-react'
import type { StatusEntry } from '@shared/ipc'
import { FileStatusDot, IconButton, isMenuKey, menuPointFor, RefPill, RepoFolderBadge, type MenuItem } from '../../components/ui'
import type { DiffSide } from '../../hooks/selection'
import { LIST_ROW_ATTR, ListSpacer, useListWindow, type ListWindow } from '../../hooks/useListWindow'
import { blockedReason, canApply, rowAction, shownCount, type FileAction } from '../../logic/changes-scope'
import { fileStatusLabel, statusKindFor } from '../../logic/file-status'
import { nextListIndex } from '../../logic/list-nav'
import { submoduleRowLabel } from '../../logic/whole-file-summary'
import { pathDetail, pathTitle, splitPath } from '../../logic/path-label'
import { useFileMenu, type FileTarget } from '../../state/FileMenuProvider'
import { useSelectionActions, useSelectionFocus } from '../../state/SelectionProvider'

const changesRowId = (index: number): string => `changes-row-${index}`

type OnFileAction = (action: FileAction, path: string) => void

/** The file menu of a row: what Stage, Unstage and Discard can do in its section, then the usual entries. */
function fileTarget(s: StatusEntry, side: DiffSide, busy: boolean, onFileAction: OnFileAction): FileTarget {
  const item = (action: FileAction, label: string): MenuItem => ({
    label,
    disabled: busy || !canApply(action, s),
    reason: blockedReason(action, s) ?? undefined,
    danger: action === 'discard',
    onSelect: () => onFileAction(action, s.path)
  })
  const actions =
    side === 'staged'
      ? [item('unstage', 'Unstage')]
      : [
          item('stage', s.conflicted ? 'Stage as resolved' : 'Stage'),
          ...(s.conflicted ? [] : [item('discard', 'Discard changes')])
        ]
  return {
    path: s.path,
    inWorkTree: s.workTreeStatus !== 'D' && s.indexStatus !== 'D',
    untracked: s.untracked,
    isRepository: Boolean(s.submodule || s.nestedRepo),
    actions
  }
}

interface RowProps {
  entry: StatusEntry
  side: DiffSide
  /** Position among the rows the arrow keys walk through, for the row id. */
  navIndex: number
  active: boolean
  checked: boolean
  busy: boolean
  onFileAction: OnFileAction
  onSelect: (path: string, side: DiffSide) => void
  onToggleChecked: (path: string) => void
  onMenu: (entry: StatusEntry, side: DiffSide, point: { x: number; y: number }) => void
}

const ChangesFileRow = memo(function ChangesFileRow({
  entry,
  side,
  navIndex,
  active,
  checked,
  busy,
  onFileAction,
  onSelect,
  onToggleChecked,
  onMenu
}: RowProps): React.JSX.Element {
  const kind = statusKindFor(entry, side)
  // Only the side that shows the rename names the old path.
  const oldPath = kind === 'renamed' || kind === 'copied' ? entry.oldPath : undefined
  const detail = pathDetail(entry.path, oldPath)
  const action = rowAction(entry, side)

  // Enter and Delete do the same for the active row, so these stay out of the Tab order, and a press on
  // one leaves the focus where it is.
  const rowButton = (fileAction: FileAction, hint: string, icon: React.ReactNode): React.JSX.Element => (
    <IconButton
      label={`${hint} ${entry.path}`}
      hint={hint}
      tabIndex={-1}
      disabled={busy}
      data-row-action={fileAction}
      onMouseDown={(e) => e.preventDefault()}
      onClick={(e) => {
        e.stopPropagation()
        onFileAction(fileAction, entry.path)
      }}
    >
      {icon}
    </IconButton>
  )

  return (
    <li
      {...{ [LIST_ROW_ATTR]: '' }}
      id={navIndex >= 0 ? changesRowId(navIndex) : undefined}
      role="option"
      aria-selected={active}
      aria-checked={checked}
      aria-label={`${fileStatusLabel(kind, oldPath)} ${entry.submodule ? 'submodule ' : entry.nestedRepo ? 'nested repository ' : ''}${entry.path}`}
      className={[active ? 'active' : '', checked ? 'checked' : ''].filter(Boolean).join(' ')}
      onClick={() => onSelect(entry.path, side)}
      onContextMenu={(e) => {
        e.preventDefault()
        onMenu(entry, side, { x: e.clientX, y: e.clientY })
      }}
      title={pathTitle(entry.path, oldPath)}
    >
      <div className="row-inline">
        <input
          type="checkbox"
          checked={checked}
          // Space on the list checks the active file, so the boxes stay out of the Tab order and a
          // click leaves keyboard focus on the list.
          tabIndex={-1}
          onMouseDown={(e) => e.preventDefault()}
          onChange={() => onToggleChecked(entry.path)}
          onClick={(e) => e.stopPropagation()}
          title="Check to include in Stage / Unstage / Discard"
        />
        <FileStatusDot kind={kind} oldPath={entry.oldPath} />
        <span className="changes-file-path">
          <span className="cell-ellipsis changes-file-name">{splitPath(entry.path).name}</span>
          {detail && <span className="cell-ellipsis muted text-xs changes-file-folder">{detail}</span>}
        </span>
        <RepoFolderBadge
          submodule={Boolean(entry.submodule)}
          nestedRepo={entry.nestedRepo}
          title={entry.submodule && submoduleRowLabel(entry.submodule)}
        />
        {entry.conflicted && <RefPill tone="danger">conflict</RefPill>}
        <span className="changes-row-actions">
          {side === 'unstaged' &&
            canApply('discard', entry) &&
            rowButton('discard', 'Discard changes', <Undo2 size={14} strokeWidth={1.75} />)}
          {action === 'stage' && rowButton('stage', 'Stage', <Plus size={14} strokeWidth={1.75} />)}
          {action === 'unstage' && rowButton('unstage', 'Unstage', <Minus size={14} strokeWidth={1.75} />)}
        </span>
      </div>
    </li>
  )
})

interface ChangesFileListProps {
  /** The list element, which holds the keyboard focus. */
  listRef: React.RefObject<HTMLDivElement | null>
  /** The files the filter shows, and how many there are without it. */
  stagedEntries: StatusEntry[]
  changesEntries: StatusEntry[]
  stagedTotal: number
  changesTotal: number
  filtering: boolean
  checked: ReadonlySet<string>
  busy: boolean
  /** Stage, unstage or discard one file (Enter, Delete, the row buttons and the menu). */
  onFileAction: OnFileAction
  onToggleChecked: (path: string) => void
  onSetGroupChecked: (paths: string[], selected: boolean) => void
}

/**
 * Staged files and other changes, each a collapsible section. Only the rows near the viewport are
 * rendered, so thousands of new files stay fast; the arrow keys walk both sections as one list.
 */
export const ChangesFileList = memo(function ChangesFileList({
  listRef: scrollerRef,
  stagedEntries,
  changesEntries,
  stagedTotal,
  changesTotal,
  filtering,
  checked,
  busy,
  onFileAction,
  onToggleChecked,
  onSetGroupChecked
}: ChangesFileListProps): React.JSX.Element {
  const { focusedStatusPath: focusedPath, diffSide } = useSelectionFocus()
  const { setFocusedStatusPath, setDiffSide } = useSelectionActions()
  const { openFileMenu } = useFileMenu()
  const [stagedOpen, setStagedExpanded] = useState(true)
  const [changesOpen, setChangesExpanded] = useState(true)
  // Sections stay open while a filter shows its results.
  const stagedExpanded = stagedOpen || filtering
  const changesExpanded = changesOpen || filtering

  const stagedListRef = useRef<HTMLUListElement>(null)
  const changesListRef = useRef<HTMLUListElement>(null)
  const stagedWindow = useListWindow(scrollerRef, stagedListRef, stagedExpanded ? stagedEntries.length : 0)
  const changesWindow = useListWindow(scrollerRef, changesListRef, changesExpanded ? changesEntries.length : 0)

  // The arrow keys walk the staged files, then the other changes, as far as they are expanded.
  const stagedNavCount = stagedExpanded ? stagedEntries.length : 0
  const navCount = stagedNavCount + (changesExpanded ? changesEntries.length : 0)
  const rowAt = (index: number): { entry: StatusEntry; side: DiffSide; sectionIndex: number } | null => {
    if (index < 0 || index >= navCount) return null
    if (index < stagedNavCount) return { entry: stagedEntries[index]!, side: 'staged', sectionIndex: index }
    const sectionIndex = index - stagedNavCount
    return { entry: changesEntries[sectionIndex]!, side: 'unstaged', sectionIndex }
  }

  const activeSectionIndex = useMemo(() => {
    if (!focusedPath) return -1
    const entries = diffSide === 'staged' ? (stagedExpanded ? stagedEntries : []) : changesExpanded ? changesEntries : []
    return entries.findIndex((s) => s.path === focusedPath)
  }, [focusedPath, diffSide, stagedExpanded, stagedEntries, changesExpanded, changesEntries])
  const navIndex =
    activeSectionIndex < 0 ? -1 : diffSide === 'staged' ? activeSectionIndex : stagedNavCount + activeSectionIndex
  const activeWindow = diffSide === 'staged' ? stagedWindow : changesWindow
  // Only a rendered row can be the active descendant.
  const activeRendered =
    activeSectionIndex >= activeWindow.startIndex && activeSectionIndex < activeWindow.endIndex

  const onSelect = useCallback(
    (path: string, side: DiffSide): void => {
      setFocusedStatusPath(path)
      setDiffSide(side)
    },
    [setFocusedStatusPath, setDiffSide]
  )

  const onMenu = useCallback(
    (entry: StatusEntry, side: DiffSide, point: { x: number; y: number }): void => {
      setFocusedStatusPath(entry.path)
      setDiffSide(side)
      openFileMenu(fileTarget(entry, side, busy, onFileAction), point)
    },
    [setFocusedStatusPath, setDiffSide, openFileMenu, busy, onFileAction]
  )

  // Enter and Delete move files out from under the active row: keep the row that is active next in view,
  // until the list is scrolled by hand.
  const followActive = useRef(false)
  const revealActive = activeWindow.scrollToRow
  useEffect(() => {
    if (followActive.current && activeSectionIndex >= 0) revealActive(activeSectionIndex)
  }, [activeSectionIndex, stagedEntries.length, changesEntries.length, revealActive])

  const revealRow = (row: { side: DiffSide; sectionIndex: number }): void => {
    ;(row.side === 'staged' ? stagedWindow : changesWindow).scrollToRow(row.sectionIndex)
  }

  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>): void => {
    // Section checkboxes and toggles handle their own keys.
    if (e.target !== e.currentTarget) return
    followActive.current = false
    if (isMenuKey(e)) {
      const row = rowAt(navIndex)
      if (!row) return
      e.preventDefault()
      revealRow(row)
      // Next frame: a row scrolled into the window is rendered by then, and the scroll's own event (which
      // closes open menus) has fired.
      const id = changesRowId(navIndex)
      requestAnimationFrame(() => {
        const el = document.getElementById(id)
        if (el) openFileMenu(fileTarget(row.entry, row.side, busy, onFileAction), menuPointFor(el))
      })
      return
    }
    if (e.key === ' ') {
      const row = rowAt(navIndex)
      if (!row) return
      e.preventDefault()
      onToggleChecked(row.entry.path)
      return
    }
    if (e.key === 'Enter' || e.key === 'Delete' || e.key === 'Backspace') {
      if (e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return
      const row = rowAt(navIndex)
      if (!row) return
      e.preventDefault()
      // A held key must not run through the whole list.
      if (e.repeat) return
      const action = e.key === 'Enter' ? rowAction(row.entry, row.side) : 'discard'
      if (!action || (action === 'discard' && (row.side === 'staged' || !canApply('discard', row.entry)))) return
      followActive.current = true
      onFileAction(action, row.entry.path)
      return
    }
    const next = nextListIndex(e.key, navIndex, navCount)
    if (next === null) return
    const row = rowAt(next)
    if (!row) return
    e.preventDefault()
    setFocusedStatusPath(row.entry.path)
    setDiffSide(row.side)
    revealRow(row)
  }

  const renderSection = (
    label: string,
    entries: StatusEntry[],
    total: number,
    side: DiffSide,
    expanded: boolean,
    onToggle: () => void,
    listRef: React.RefObject<HTMLUListElement | null>,
    win: ListWindow,
    navOffset: number
  ): React.JSX.Element | null => {
    if (entries.length === 0) return null
    const allChecked = entries.every((s) => checked.has(s.path))
    return (
      <div className="changes-file-section" role="group" aria-label={label}>
        <div className="changes-file-section-header">
          <label className="row-inline changes-select-all changes-file-section-check">
            <input
              type="checkbox"
              checked={allChecked}
              disabled={busy}
              onChange={(e) => onSetGroupChecked(entries.map((s) => s.path), e.target.checked)}
              title={`Select all ${filtering ? 'shown ' : ''}${label.toLowerCase()} files`}
            />
          </label>
          <button
            type="button"
            className="panel-title panel-disclosure changes-file-section-toggle"
            onClick={onToggle}
            disabled={filtering}
            aria-expanded={expanded}
            title={expanded ? `Collapse ${label}` : `Expand ${label}`}
          >
            <span>
              {label} ({shownCount(entries.length, total, filtering)})
            </span>
            <span className="muted">{expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}</span>
          </button>
        </div>
        {expanded && (
          <ul ref={listRef} className="file-list" role="presentation">
            <ListSpacer rows={win.startIndex} rowHeight={win.rowHeight} />
            {entries.slice(win.startIndex, win.endIndex).map((s, i) => {
              const sectionIndex = win.startIndex + i
              return (
                <ChangesFileRow
                  key={s.path}
                  entry={s}
                  side={side}
                  navIndex={navOffset + sectionIndex}
                  active={focusedPath === s.path && diffSide === side}
                  checked={checked.has(s.path)}
                  busy={busy}
                  onFileAction={onFileAction}
                  onSelect={onSelect}
                  onToggleChecked={onToggleChecked}
                  onMenu={onMenu}
                />
              )
            })}
            <ListSpacer rows={entries.length - win.endIndex} rowHeight={win.rowHeight} />
          </ul>
        )}
      </div>
    )
  }

  return (
    <div
      ref={scrollerRef}
      className="changes-file-list"
      role="listbox"
      aria-label="Changed files"
      tabIndex={0}
      aria-activedescendant={navIndex >= 0 && activeRendered ? changesRowId(navIndex) : undefined}
      onKeyDown={onKeyDown}
      onWheel={() => {
        followActive.current = false
      }}
      data-pane-focus
    >
      {filtering && navCount === 0 && (
        <p className="muted text-sm changes-filter-empty" role="presentation">
          No files match
        </p>
      )}
      {renderSection(
        'Staged',
        stagedEntries,
        stagedTotal,
        'staged',
        stagedExpanded,
        () => setStagedExpanded((v) => !v),
        stagedListRef,
        stagedWindow,
        0
      )}
      {renderSection(
        'Changes',
        changesEntries,
        changesTotal,
        'unstaged',
        changesExpanded,
        () => setChangesExpanded((v) => !v),
        changesListRef,
        changesWindow,
        stagedNavCount
      )}
    </div>
  )
})
