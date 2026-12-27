import { useEffect, useEffectEvent, useMemo, useRef, useState } from 'react'
import type React from 'react'
import type { FileChange } from '@shared/ipc'
import { LIST_ROW_ATTR, ListSpacer, useListWindow } from '../hooks/useListWindow'
import type { FileStatusKind } from '../logic/file-status'
import {
  buildFileTree,
  fileRowIndex,
  folderRowIndex,
  isFolderOpen,
  NONE_CLOSED,
  setFolderOpen,
  treeStep,
  visibleItems,
  type FileTreeFile,
  type FileTreeFolder
} from '../logic/file-tree'
import { nextListIndex } from '../logic/list-nav'
import { pathTitle, renameDetail } from '../logic/path-label'
import { useLayoutPrefsState } from '../state/LayoutProvider'
import { FileListViewSwitch } from './FileListViewSwitch'
import { FileTreeFolderRow, treeListStyle, treeRowProps } from './FileTreeRow'
import { FileStatusDot, isMenuKey, menuPointFor, RepoFolderBadge } from './ui'

const pathOf = (file: FileChange): string => file.path

interface ChangedFilesListProps<T extends FileChange> {
  label: string
  /** Of the list element. */
  className: string
  /** Starts the ids of the rows. */
  idPrefix: string
  /** What the files belong to: with another one, the list starts at its top with every folder open. */
  listKey: string
  files: readonly T[]
  /** Tells the files apart, by default by their path; always the same function. */
  keyOf?: (file: T) => string
  kindOf?: (file: T) => FileStatusKind
  selected: T | null | undefined
  onSelect: (file: T) => void
  onMenu?: (file: T, point: { x: number; y: number }) => void
  /** Escape on the list; true when it was used. */
  onEscape?: () => boolean
  /** More on a file: below it in the list, at the end of its row in the tree. It has the same height for every file. */
  details?: (file: T) => React.ReactNode
  /** Files left out of `files`. */
  omitted?: number
  /** Notes after the rows, as `<li role="presentation">`. */
  children?: React.ReactNode
  /** F6 goes to this list first. */
  paneFocus?: boolean
}

/** The files a commit, a comparison or a stash changed, as a list or in their folders. Only rows near the viewport are rendered. */
export function ChangedFilesList<T extends FileChange>({
  label,
  className,
  idPrefix,
  listKey,
  files,
  keyOf = pathOf,
  kindOf = (file) => file.status,
  selected,
  onSelect,
  onMenu,
  onEscape,
  details,
  omitted = 0,
  children,
  paneFocus
}: ChangedFilesListProps<T>): React.JSX.Element {
  const asTree = useLayoutPrefsState().fileListView === 'tree'
  const listRef = useRef<HTMLUListElement>(null)
  const [folders, setFolders] = useState({ listKey, closed: NONE_CLOSED, active: null as string | null })
  const current = folders.listKey === listKey ? folders : { listKey, closed: NONE_CLOSED, active: null }
  const { closed } = current

  const tree = useMemo(() => (asTree ? buildFileTree(files, keyOf) : null), [asTree, files, keyOf])
  const rows = useMemo(() => tree && visibleItems(tree, closed), [tree, closed])
  const count = rows?.length ?? files.length
  const win = useListWindow(listRef, listRef, count)
  const { scrollToRow } = win

  const selectedKey = selected ? keyOf(selected) : null
  const activeIndex = useMemo(() => {
    if (!tree || !rows) return selectedKey === null ? -1 : files.findIndex((file) => keyOf(file) === selectedKey)
    const folder = current.active === null ? -1 : folderRowIndex(rows, current.active)
    return folder >= 0 ? folder : fileRowIndex(tree, rows, selectedKey)
  }, [tree, rows, files, keyOf, selectedKey, current.active])

  // Another commit's list starts at its top, where its first file is selected.
  useEffect(() => {
    if (listRef.current) listRef.current.scrollTop = 0
  }, [listKey])
  // Between list and tree the active row is somewhere else.
  const shownAsTree = useRef(asTree)
  const revealAfterSwitch = useEffectEvent(() => {
    if (shownAsTree.current === asTree) return
    shownAsTree.current = asTree
    if (activeIndex >= 0) scrollToRow(activeIndex)
  })
  useEffect(() => revealAfterSwitch(), [asTree])

  const rowId = (index: number): string => `${idPrefix}-${index}`
  const select = (file: T): void => {
    if (current.active !== null) setFolders({ ...current, active: null })
    onSelect(file)
  }
  const goTo = (index: number): void => {
    const item = rows?.[index]
    if (item?.kind === 'folder') setFolders({ ...current, active: item.path })
    else {
      const file = item?.file ?? files[index]
      if (file) select(file)
    }
    scrollToRow(index)
  }
  const toggle = (folder: FileTreeFolder, open: boolean): void =>
    setFolders({ listKey, closed: setFolderOpen(closed, folder, open), active: folder.path })

  const onKeyDown = (e: React.KeyboardEvent<HTMLUListElement>): void => {
    const item = rows?.[activeIndex]
    if (isMenuKey(e)) {
      const file = rows ? (item?.kind === 'file' ? item.file : undefined) : files[activeIndex]
      if (!file || !onMenu) return
      e.preventDefault()
      scrollToRow(activeIndex)
      // Next frame: a row scrolled into the window is rendered by then, and the scroll's own event (which
      // closes open menus) has fired.
      const id = rowId(activeIndex)
      requestAnimationFrame(() => {
        const row = document.getElementById(id)
        if (row) onMenu(file, menuPointFor(row))
      })
      return
    }
    if (e.key === 'Escape') {
      if (onEscape?.()) e.preventDefault()
      return
    }
    if (rows && !(e.ctrlKey || e.altKey || e.metaKey || e.shiftKey)) {
      if (item?.kind === 'folder' && e.key === 'Enter') {
        e.preventDefault()
        if (!e.repeat) toggle(item, !isFolderOpen(item, closed))
        return
      }
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault()
        const step = treeStep(e.key, rows, activeIndex, closed)
        if (step?.kind === 'toggle') toggle(step.folder, step.open)
        else if (step) goTo(step.index)
        return
      }
    }
    const next = nextListIndex(e.key, activeIndex, count)
    if (next === null) return
    e.preventDefault()
    goTo(next)
  }

  const renderFile = (file: T, index: number, item?: FileTreeFile<T>): React.JSX.Element => {
    const key = keyOf(file)
    const from = item && renameDetail(file.path, file.oldPath)
    const more = details?.(file)
    return (
      <li
        {...{ [LIST_ROW_ATTR]: '' }}
        key={key}
        id={rowId(index)}
        role="option"
        {...(item && treeRowProps(item))}
        aria-selected={key === selectedKey}
        className={[item ? 'file-tree-row' : '', index === activeIndex ? 'active' : key === selectedKey ? 'shown' : '']
          .filter(Boolean)
          .join(' ')}
        onClick={() => select(file)}
        onContextMenu={
          onMenu &&
          ((e) => {
            e.preventDefault()
            select(file)
            onMenu(file, { x: e.clientX, y: e.clientY })
          })
        }
        title={pathTitle(file.path, file.oldPath)}
      >
        <div className="row-inline">
          <FileStatusDot kind={kindOf(file)} oldPath={file.oldPath} />
          {item ? (
            <span className="changes-file-path">
              <span className="cell-ellipsis changes-file-name">{item.label}</span>
              {from && <span className="cell-ellipsis muted text-xs changes-file-folder">{from}</span>}
            </span>
          ) : (
            <span className="cell-ellipsis">{file.path}</span>
          )}
          <RepoFolderBadge submodule={file.submodule} />
          {item && more && <span className="muted text-xs file-tree-details">{more}</span>}
        </div>
        {!item && more && <span className="muted text-xs">{more}</span>}
      </li>
    )
  }

  const total = files.length + omitted
  return (
    <div className="file-list-pane">
      <div className="file-list-toolbar">
        <span className="muted text-sm cell-ellipsis">{total > 0 ? `${total} file${total === 1 ? '' : 's'}` : 'Files'}</span>
        <FileListViewSwitch />
      </div>
      <ul
        ref={listRef}
        className={`file-list ${className}`}
        role={rows?.length ? 'tree' : 'listbox'}
        aria-label={label}
        tabIndex={0}
        aria-activedescendant={activeIndex >= win.startIndex && activeIndex < win.endIndex ? rowId(activeIndex) : undefined}
        onKeyDown={onKeyDown}
        style={tree ? treeListStyle(tree.maxDepth) : undefined}
        {...(paneFocus && { 'data-pane-focus': true })}
      >
        <ListSpacer rows={win.startIndex} rowHeight={win.rowHeight} />
        {Array.from({ length: win.endIndex - win.startIndex }, (_, i) => {
          const index = win.startIndex + i
          const item = rows?.[index]
          if (item?.kind !== 'folder') return renderFile(item?.file ?? files[index]!, index, item)
          const open = isFolderOpen(item, closed)
          return (
            <FileTreeFolderRow
              key={`folder:${item.path}`}
              id={rowId(index)}
              folder={item}
              open={open}
              active={index === activeIndex}
              onClick={() => toggle(item, !open)}
            />
          )
        })}
        <ListSpacer rows={count - win.endIndex} rowHeight={win.rowHeight} />
        {children}
      </ul>
    </div>
  )
}
