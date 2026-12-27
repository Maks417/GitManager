import type React from 'react'
import { Check } from 'lucide-react'
import type { ConflictFile } from '@shared/ipc'

interface MergeFileButtonsProps {
  files: ConflictFile[]
  /** Files resolved while the editor is open; Git no longer lists them as conflicted. */
  doneFiles: string[]
  activePath: string | null
  /** Conflicts left in the open file as edited; null while it loads. */
  activeCount: number | null
  /** Conflicts Git left in each file opened so far. */
  conflictCounts: Record<string, number>
  onOpen: (path: string) => void
}

/** One button per conflicted file, then the files resolved so far. */
export function MergeFileButtons({
  files,
  doneFiles,
  activePath,
  activeCount,
  conflictCounts,
  onOpen
}: MergeFileButtonsProps): React.JSX.Element {
  const doneOnly = doneFiles.filter((path) => !files.some((f) => f.path === path))
  return (
    <>
      {files.map((f) => {
        const count = f.path === activePath && activeCount !== null ? activeCount : conflictCounts[f.path]
        return (
          <button
            key={f.path}
            className={f.path === activePath ? 'primary' : ''}
            title={f.path}
            onClick={() => onOpen(f.path)}
          >
            <span className="cell-ellipsis">{f.path}</span>
            {count !== undefined && (
              <span className="merge-file-count" title={`${count} conflict${count === 1 ? '' : 's'} left`}>
                {count}
              </span>
            )}
          </button>
        )
      })}
      {doneOnly.map((path) => (
        <button key={path} className="merge-file-done" disabled title={`${path} — resolved and staged`}>
          <Check size={12} strokeWidth={2} aria-hidden />
          <span className="cell-ellipsis">{path}</span>
        </button>
      ))}
      {files.length === 0 && <span className="muted">No unmerged paths</span>}
    </>
  )
}
