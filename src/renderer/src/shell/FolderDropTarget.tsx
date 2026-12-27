import { useEffect, useEffectEvent, useState } from 'react'
import type React from 'react'
import { FolderPlus } from 'lucide-react'
import { isFileDrag } from '../logic/folder-drop'
import { openModals } from '../logic/modal-stack'
import { useGitActions } from '../state/GitActionsProvider'
import { useSession } from '../state/RepoSessionProvider'

/** Folders dragged from the file manager onto the window are added as repositories. */
export function FolderDropTarget(): React.JSX.Element | null {
  const { startupStatus } = useSession()
  const { addDroppedFolders } = useGitActions()
  const [dragging, setDragging] = useState(false)

  // Not behind an open dialog, like File → Add Local Repository: opening another repository would change what
  // the dialog is about, or close it with what was typed. Nor before the saved list is loaded.
  const accepts = (): boolean => startupStatus === 'ready' && openModals.isEmpty()

  const onDragOver = useEffectEvent((e: DragEvent): void => {
    if (!e.dataTransfer || !isFileDrag(e.dataTransfer.types)) return
    e.preventDefault()
    const accepted = accepts()
    e.dataTransfer.dropEffect = accepted ? 'copy' : 'none'
    setDragging(accepted)
  })
  const onDrop = useEffectEvent((e: DragEvent): void => {
    if (!e.dataTransfer || !isFileDrag(e.dataTransfer.types)) return
    e.preventDefault()
    setDragging(false)
    // Read now: the list is empty once this event is over.
    const files = [...e.dataTransfer.files]
    if (files.length > 0 && accepts()) void addDroppedFolders(files)
  })

  useEffect(() => {
    const over = (e: DragEvent): void => onDragOver(e)
    const drop = (e: DragEvent): void => onDrop(e)
    // Without a next element the drag left the window or was cancelled; otherwise it only moved on inside it.
    const leave = (e: DragEvent): void => {
      if (!e.relatedTarget) setDragging(false)
    }
    // The pointer sends nothing during a drag from outside: moving again means it is over, however it ended.
    const moved = (): void => setDragging(false)
    window.addEventListener('dragover', over)
    window.addEventListener('dragleave', leave)
    window.addEventListener('drop', drop)
    window.addEventListener('pointermove', moved)
    return () => {
      window.removeEventListener('dragover', over)
      window.removeEventListener('dragleave', leave)
      window.removeEventListener('drop', drop)
      window.removeEventListener('pointermove', moved)
    }
  }, [])

  if (!dragging) return null
  return (
    // Hidden from screen readers: it only follows the mouse, and the File menu does the same with the keyboard.
    <div className="folder-drop" aria-hidden>
      <div className="folder-drop-text">
        <FolderPlus size={20} strokeWidth={1.75} />
        <span>Drop a folder to add it as a repository</span>
      </div>
    </div>
  )
}
