import { useCallback, useEffect, useState } from 'react'
import type React from 'react'
import type { ConflictFile } from '@shared/ipc'
import { parseConflictMarkers } from '@merge-core/conflict'
import { toErrorMessage } from '../../lib/errors'
import { takeBom, type EditableSides } from '../../logic/merge-bom'

/** A value that belongs to one load of one file: another file, or loading the file again, makes it stale. */
export interface ForFile<T> {
  key: string
  value: T
}

interface MergeFiles {
  files: ConflictFile[]
  /** Files resolved while the editor is open; Git no longer lists them as conflicted. */
  doneFiles: string[]
  setDoneFiles: React.Dispatch<React.SetStateAction<string[]>>
  /** Conflicts Git left in each file opened so far. */
  conflictCounts: Record<string, number>
  activePath: string | null
  setActivePath: (path: string) => void
  /** Names one load of the open file, for `ForFile`. */
  fileKey: string | null
  /** The open file; null while it loads, or when that failed. */
  sides: EditableSides | null
  sidesLoading: boolean
  loadFiles: () => Promise<ConflictFile[]>
}

/** The conflicted files of the repository, and the sides of the open one. */
export function useMergeFiles(repoPath: string, setError: (message: string | null) => void): MergeFiles {
  const [files, setFiles] = useState<ConflictFile[]>([])
  const [doneFiles, setDoneFiles] = useState<string[]>([])
  const [conflictCounts, setConflictCounts] = useState<Record<string, number>>({})
  const [activePath, setActivePath] = useState<string | null>(null)
  const [reloadKey, setReloadKey] = useState(0)
  const fileKey = activePath === null ? null : `${reloadKey}\0${activePath}`
  // Kept with the load they belong to, so a new file starts clean without resetting state in an effect.
  const [loaded, setLoaded] = useState<ForFile<EditableSides | null> | null>(null)

  const sides = loaded?.key === fileKey ? loaded.value : null
  const sidesLoading = fileKey !== null && loaded?.key !== fileKey

  const showFiles = useCallback((list: ConflictFile[]): void => {
    setFiles(list)
    setActivePath((prev) => (prev && list.some((f) => f.path === prev) ? prev : (list[0]?.path ?? null)))
    setReloadKey((k) => k + 1)
  }, [])

  const loadFiles = useCallback(async (): Promise<ConflictFile[]> => {
    const list = await window.gitManager.merge.listConflicts(repoPath)
    showFiles(list)
    return list
  }, [repoPath, showFiles])

  useEffect(() => {
    let cancelled = false
    window.gitManager.merge.listConflicts(repoPath).then(
      (list) => {
        if (!cancelled) showFiles(list)
      },
      (err) => {
        if (!cancelled) setError(toErrorMessage(err))
      }
    )
    return () => {
      cancelled = true
    }
  }, [repoPath, showFiles, setError])

  useEffect(() => {
    if (activePath === null || fileKey === null) return
    // Ignore responses for a file the user already navigated away from.
    let cancelled = false
    window.gitManager.merge.getSides(repoPath, activePath).then(
      (s) => {
        if (cancelled) return
        setLoaded({ key: fileKey, value: takeBom(s) })
        setConflictCounts((counts) => ({ ...counts, [activePath]: parseConflictMarkers(s.result).length }))
      },
      (err) => {
        if (cancelled) return
        // This load has nothing to show; it is no longer loading either.
        setLoaded({ key: fileKey, value: null })
        setError(toErrorMessage(err))
      }
    )
    return () => {
      cancelled = true
    }
  }, [activePath, fileKey, repoPath, setError])

  return {
    files,
    doneFiles,
    setDoneFiles,
    conflictCounts,
    activePath,
    setActivePath,
    fileKey,
    sides,
    sidesLoading,
    loadFiles
  }
}
