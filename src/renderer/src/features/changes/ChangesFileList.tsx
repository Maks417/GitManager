import { memo, useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react'
import type React from 'react'
import { ChevronDown, ChevronRight, Minus, Plus, Undo2 } from 'lucide-react'
import type { StatusEntry } from '@shared/ipc'
import { FileTreeFolderRow, treeListStyle, treeRowProps } from '../../components/FileTreeRow'
import { FileStatusDot, IconButton, isMenuKey, menuPointFor, RefPill, RepoFolderBadge, type MenuItem } from '../../components/ui'
import type { DiffSide } from '../../hooks/selection'
import { LIST_ROW_ATTR, ListSpacer, useListWindow, type ListWindow } from '../../hooks/useListWindow'
import { blockedReason, canApply, folderAction, rowAction, shownCount, type FileAction } from '../../logic/changes-scope'
import { fileStatusLabel, statusKindFor } from '../../logic/file-status'
import { folderCheckState, isFolderOpen, treeStep, type FileTreeFolder } from '../../logic/file-tree'
import { nextListIndex } from '../../logic/list-nav'
import { submoduleRowLabel } from '../../logic/whole-file-summary'
import { pathDetail, pathTitle, renameDetail, splitPath } from '../../logic/path-label'
import { useFileMenu, type FileTarget } from '../../state/FileMenuProvider'
import { useSelectionActions, useSelectionFocus } from '../../state/SelectionProvider'
import type { ChangesTree } from './useChangesTree'

const changesRowId = (index: number): string => `changes-row-${index}`

type OnFileAction = (action: FileAction, path: string) => void
type OnFolderAction = (action: FileAction, folder: FileTreeFolder) => void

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

/** The menu of a folder: the same actions for the files below it that they apply to. */
function folderTarget(
  folder: FileTreeFolder,
  entries: readonly StatusEntry[],
  side: DiffSide,
  busy: boolean,
  onFolderAction: OnFolderAction
): FileTarget {
  const actions = side === 'staged' ? (['unstage'] as const) : (['stage', 'discard'] as const)
  return {
    path: folder.path,
    isFolder: true,
    inWorkTree: entries.some((s) => s.workTreeStatus !== 'D' && s.indexStatus !== 'D'),
    actions: actions.map((action) => {
      const { label, paths, reason } = folderAction(action, entries)
      return {
        label,
        disabled: busy || paths.length === 0,
        reason: reason ?? undefined,
        danger: action === 'discard',
        onSelect: () => onFolderAction(action, folder)
      }
    })
  }
}

interface RowProps {
  entry: StatusEntry
  /** Its place in the tree; none in the flat list. Plain numbers, so a tree built anew renders only rows that moved. */
  depth?: number
  position?: number
  siblings?: number
  side: DiffSide
  /** Position among the rows the arrow keys walk through, for the row id. */
  navIndex: number
  active: boolean
  /** The diff is of this file: the active row or, while a folder is active, the file that was. */
  shown: boolean
  checked: boolean
  busy: boolean
  onFileAction: OnFileAction
  onSelect: (path: string, side: DiffSide) => void
  onToggleChecked: (path: string) => void
  onMenu: (entry: StatusEntry, side: DiffSide, point: { x: number; y: number }) => void
}

const ChangesFileRow = memo(function ChangesFileRow({
  entry,
  depth,
  position = 1,
  siblings = 1,
  side,
  navIndex,
  active,
  shown,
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
  const inTree = depth !== undefined
  const { name } = splitPath(entry.path)
  const detail = inTree ? renameDetail(entry.path, oldPath) : pathDetail(entry.path, oldPath)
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
      {...(inTree && treeRowProps({ depth, position, siblings }))}
      aria-selected={shown}
      aria-checked={checked}
      aria-label={`${fileStatusLabel(kind, oldPath)} ${entry.submodule ? 'submodule ' : entry.nestedRepo ? 'nested repository ' : ''}${inTree ? name : entry.path}`}
      className={[inTree ? 'file-tree-row' : '', active ? 'active' : shown ? 'shown' : '', checked ? 'checked' : ''].filter(Boolean).join(' ')}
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
          <span className="cell-ellipsis changes-file-name">{name}</span>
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

/** A row the arrow keys walk through. */
type NavRow = { side: DiffSide; sectionIndex: number } & (
  | { entry: StatusEntry; folder?: undefined }
  | { folder: FileTreeFolder; entry?: undefined }
)

interface ChangesFileListProps {
  /** The list element, which holds the keyboard focus. */
  listRef: React.RefObject<HTMLDivElement | null>
  /** The files the filter shows, and how many there are without it. */
  stagedEntries: StatusEntry[]
  changesEntries: StatusEntry[]
  stagedTotal: number
  changesTotal: number
  filtering: boolean
  /** The same files in their folders; null for the flat list. */
  tree: ChangesTree | null
  checked: ReadonlySet<string>
  busy: boolean
  /** Stage, unstage or discard one file (Enter, Delete, the row buttons and the menu). */
  onFileAction: OnFileAction
  /** The same for the files below a folder (its menu). */
  onFolderAction: OnFolderAction
  onToggleChecked: (path: string) => void
  onSetGroupChecked: (paths: string[], selected: boolean) => void
}

/**
 * Staged files and other changes, each a collapsible section, as flat lists or as trees of folders. Only the
 * rows near the viewport are rendered, so thousands of new files stay fast; the arrow keys walk both sections as
 * one list.
 */
export const ChangesFileList = memo(function ChangesFileList({
  listRef: scrollerRef,
  stagedEntries,
  changesEntries,
  stagedTotal,
  changesTotal,
  filtering,
  tree,
  checked,
  busy,
  onFileAction,
  onFolderAction,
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
  // Rows of each section; the folders of a tree are rows too.
  const stagedCount = stagedExpanded ? (tree?.staged.rows ?? stagedEntries).length : 0
  const changesCount = changesExpanded ? (tree?.unstaged.rows ?? changesEntries).length : 0
  const stagedWindow = useListWindow(scrollerRef, stagedListRef, stagedCount)
  const changesWindow = useListWindow(scrollerRef, changesListRef, changesCount)

  // The arrow keys walk the staged files, then the other changes, as far as they are expanded.
  const navCount = stagedCount + changesCount
  const rowAt = (index: number): NavRow | null => {
    if (index < 0 || index >= navCount) return null
    const side = index < stagedCount ? 'staged' : 'unstaged'
    const sectionIndex = side === 'staged' ? index : index - stagedCount
    if (!tree) return { entry: (side === 'staged' ? stagedEntries : changesEntries)[sectionIndex]!, side, sectionIndex }
    const item = tree[side].rows[sectionIndex]!
    return item.kind === 'folder' ? { folder: item, side, sectionIndex } : { entry: item.file, side, sectionIndex }
  }

  const focusedIndex = useMemo(() => {
    if (tree || !focusedPath) return -1
    const entries = diffSide === 'staged' ? (stagedExpanded ? stagedEntries : []) : changesExpanded ? changesEntries : []
    return entries.findIndex((s) => s.path === focusedPath)
  }, [tree, focusedPath, diffSide, stagedExpanded, stagedEntries, changesExpanded, changesEntries])
  // In a tree the active row can be a folder, in either section.
  const activeSide = !tree ? diffSide : tree.staged.activeIndex >= 0 ? 'staged' : 'unstaged'
  const activeExpanded = activeSide === 'staged' ? stagedExpanded : changesExpanded
  const activeSectionIndex = !tree ? focusedIndex : activeExpanded ? tree[activeSide].activeIndex : -1
  const navIndex =
    activeSectionIndex < 0 ? -1 : activeSide === 'staged' ? activeSectionIndex : stagedCount + activeSectionIndex
  const activeWindow = activeSide === 'staged' ? stagedWindow : changesWindow
  // Only a rendered row can be the active descendant.
  const activeRendered =
    activeSectionIndex >= activeWindow.startIndex && activeSectionIndex < activeWindow.endIndex

  const setActiveFolder = tree?.setActiveFolder
  const onSelect = useCallback(
    (path: string, side: DiffSide): void => {
      setActiveFolder?.(null)
      setFocusedStatusPath(path)
      setDiffSide(side)
    },
    [setActiveFolder, setFocusedStatusPath, setDiffSide]
  )

  const onMenu = useCallback(
    (entry: StatusEntry, side: DiffSide, point: { x: number; y: number }): void => {
      onSelect(entry.path, side)
      openFileMenu(fileTarget(entry, side, busy, onFileAction), point)
    },
    [onSelect, openFileMenu, busy, onFileAction]
  )

  /** The files below a folder. */
  const filesOf = (side: DiffSide, folder: FileTreeFolder): readonly StatusEntry[] =>
    tree ? tree[side].tree.files.slice(folder.start, folder.end) : []
  const stagedTree = tree?.staged.tree
  const changesTree = tree?.unstaged.tree
  const stagedChecks = useMemo(() => stagedTree && folderCheckState(stagedTree, checked), [stagedTree, checked])
  const changesChecks = useMemo(() => changesTree && folderCheckState(changesTree, checked), [changesTree, checked])

  // Enter and Delete move files out from under the active row: keep the row that is active next in view,
  // until the list is scrolled by hand.
  const followActive = useRef(false)
  const revealActive = activeWindow.scrollToRow
  useEffect(() => {
    if (followActive.current && activeSectionIndex >= 0) revealActive(activeSectionIndex)
  }, [activeSectionIndex, stagedEntries.length, changesEntries.length, revealActive])

  // Between list and tree the active row is somewhere else.
  const asTree = tree !== null
  const shownAsTree = useRef(asTree)
  const revealAfterSwitch = useEffectEvent(() => {
    if (shownAsTree.current === asTree) return
    shownAsTree.current = asTree
    if (activeSectionIndex >= 0) revealActive(activeSectionIndex)
  })
  useEffect(() => revealAfterSwitch(), [asTree])

  const revealRow = (row: { side: DiffSide; sectionIndex: number }): void => {
    ;(row.side === 'staged' ? stagedWindow : changesWindow).scrollToRow(row.sectionIndex)
  }

  const targetOf = (row: NavRow): FileTarget =>
    row.folder
      ? folderTarget(row.folder, filesOf(row.side, row.folder), row.side, busy, onFolderAction)
      : fileTarget(row.entry, row.side, busy, onFileAction)

  const goTo = (row: NavRow): void => {
    if (row.folder) tree?.setActiveFolder({ side: row.side, path: row.folder.path })
    else onSelect(row.entry.path, row.side)
    revealRow(row)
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
        if (el) openFileMenu(targetOf(row), menuPointFor(el))
      })
      return
    }
    if (e.key === ' ') {
      const row = rowAt(navIndex)
      if (!row) return
      e.preventDefault()
      if (row.folder) {
        const checks = row.side === 'staged' ? stagedChecks : changesChecks
        const paths = filesOf(row.side, row.folder).map((s) => s.path)
        if (!busy) onSetGroupChecked(paths, checks?.(row.folder) !== 'all')
      } else onToggleChecked(row.entry.path)
      return
    }
    if (tree && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
      const row = rowAt(navIndex)
      if (!row || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return
      e.preventDefault()
      const { rows, closed } = tree[row.side]
      const step = treeStep(e.key, rows, row.sectionIndex, closed, tree.fixed)
      if (step?.kind === 'toggle') tree.toggleFolder(row.side, step.folder, step.open)
      else if (step) goTo(rowAt(step.index + navIndex - row.sectionIndex)!)
      return
    }
    if (e.key === 'Enter' || e.key === 'Delete' || e.key === 'Backspace') {
      if (e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return
      const row = rowAt(navIndex)
      if (!row) return
      e.preventDefault()
      // A held key must not run through the whole list.
      if (e.repeat) return
      if (row.folder) {
        // As in the sidebar. Whole folders are staged and discarded from the menu or the buttons.
        if (e.key === 'Enter') tree?.toggleFolder(row.side, row.folder, !isFolderOpen(row.folder, tree[row.side].closed))
        return
      }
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
    goTo(row)
  }

  const renderRow = (side: DiffSide, sectionIndex: number, navOffset: number): React.JSX.Element => {
    const item = tree?.[side].rows[sectionIndex]
    const isActive = activeSide === side && activeSectionIndex === sectionIndex
    if (tree && item?.kind === 'folder') {
      const open = isFolderOpen(item, tree[side].closed)
      return (
        <FileTreeFolderRow
          key={`folder:${item.path}`}
          id={changesRowId(navOffset + sectionIndex)}
          folder={item}
          open={open}
          active={isActive}
          check={{
            state: (side === 'staged' ? stagedChecks : changesChecks)?.(item) ?? 'none',
            disabled: busy,
            onChange: (on) => onSetGroupChecked(filesOf(side, item).map((s) => s.path), on)
          }}
          onClick={() => tree.toggleFolder(side, item, !open)}
          onContextMenu={(point) => {
            tree.setActiveFolder({ side, path: item.path })
            openFileMenu(folderTarget(item, filesOf(side, item), side, busy, onFolderAction), point)
          }}
        />
      )
    }
    const file = item?.kind === 'file' ? item : undefined
    const entry = file?.file ?? (side === 'staged' ? stagedEntries : changesEntries)[sectionIndex]!
    return (
      <ChangesFileRow
        key={entry.path}
        entry={entry}
        depth={file?.depth}
        position={file?.position}
        siblings={file?.siblings}
        side={side}
        navIndex={navOffset + sectionIndex}
        active={isActive}
        shown={focusedPath === entry.path && diffSide === side}
        checked={checked.has(entry.path)}
        busy={busy}
        onFileAction={onFileAction}
        onSelect={onSelect}
        onToggleChecked={onToggleChecked}
        onMenu={onMenu}
      />
    )
  }

  const renderSection = (
    label: string,
    entries: StatusEntry[],
    total: number,
    side: DiffSide,
    expanded: boolean,
    rowCount: number,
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
          <ul
            ref={listRef}
            className="file-list"
            role="presentation"
            style={tree ? treeListStyle(tree[side].tree.maxDepth) : undefined}
          >
            <ListSpacer rows={win.startIndex} rowHeight={win.rowHeight} />
            {Array.from({ length: win.endIndex - win.startIndex }, (_, i) => renderRow(side, win.startIndex + i, navOffset))}
            <ListSpacer rows={rowCount - win.endIndex} rowHeight={win.rowHeight} />
          </ul>
        )}
      </div>
    )
  }

  return (
    <div
      ref={scrollerRef}
      className="changes-file-list"
      role={tree ? 'tree' : 'listbox'}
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
        stagedCount,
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
        changesCount,
        () => setChangesExpanded((v) => !v),
        changesListRef,
        changesWindow,
        stagedCount
      )}
    </div>
  )
})
