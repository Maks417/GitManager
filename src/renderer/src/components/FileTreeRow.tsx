import type React from 'react'
import { ChevronDown, ChevronRight, Folder } from 'lucide-react'
import { LIST_ROW_ATTR } from '../hooks/useListWindow'
import type { CheckState, FileTreeFolder } from '../logic/file-tree'

/** On the list that holds the rows: how deep they go, which narrows the indent of a deep tree (see `.file-tree-row`). */
export const treeListStyle = (maxDepth: number): React.CSSProperties => ({
  ['--tree-depth' as string]: Math.max(1, maxDepth)
})

/** Role, level and indent of a tree row, on the `<li>`. */
export function treeRowProps(item: Pick<FileTreeFolder, 'depth' | 'position' | 'siblings'>): React.LiHTMLAttributes<HTMLLIElement> {
  return {
    role: 'treeitem',
    'aria-level': item.depth + 1,
    // Only the rows near the viewport are in the page, so assistive technology cannot count them.
    'aria-posinset': item.position,
    'aria-setsize': item.siblings,
    style: { ['--depth' as string]: item.depth }
  }
}

interface FileTreeFolderRowProps {
  id: string | undefined
  folder: FileTreeFolder
  open: boolean
  active: boolean
  /** With a check box for all files below it. */
  check?: { state: CheckState; disabled: boolean; onChange: (checked: boolean) => void }
  onClick: () => void
  onContextMenu?: (point: { x: number; y: number }) => void
}

/** A folder row of a file tree. */
export function FileTreeFolderRow({
  id,
  folder,
  open,
  active,
  check,
  onClick,
  onContextMenu
}: FileTreeFolderRowProps): React.JSX.Element {
  const count = folder.end - folder.start
  return (
    <li
      {...{ [LIST_ROW_ATTR]: '' }}
      {...treeRowProps(folder)}
      id={id}
      aria-expanded={open}
      aria-checked={check && (check.state === 'some' ? 'mixed' : check.state === 'all')}
      aria-label={`${folder.label}, ${count} file${count === 1 ? '' : 's'}`}
      className={['file-tree-row file-tree-folder', active ? 'active' : '', check?.state === 'all' ? 'checked' : '']
        .filter(Boolean)
        .join(' ')}
      title={folder.path}
      onClick={onClick}
      onContextMenu={(e) => {
        e.preventDefault()
        onContextMenu?.({ x: e.clientX, y: e.clientY })
      }}
    >
      <div className="row-inline">
        {check && (
          <input
            type="checkbox"
            ref={(el) => {
              if (el) el.indeterminate = check.state === 'some'
            }}
            checked={check.state === 'all'}
            disabled={check.disabled}
            // As on the files: Space on the list does the same, and a click leaves the focus on the list.
            tabIndex={-1}
            onMouseDown={(e) => e.preventDefault()}
            onChange={(e) => check.onChange(e.target.checked)}
            onClick={(e) => e.stopPropagation()}
            title="Check every file in this folder"
          />
        )}
        <span className="muted file-tree-chevron">{open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}</span>
        <Folder size={14} strokeWidth={1.75} className="muted file-tree-icon" aria-hidden />
        <span className="cell-ellipsis file-tree-label">{folder.label}</span>
        <span className="muted text-xs file-tree-count">{count}</span>
      </div>
    </li>
  )
}
