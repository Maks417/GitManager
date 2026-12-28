import { createContext, useCallback, useMemo, useState } from 'react'
import type React from 'react'
import type { WorkTreeFile } from '@shared/ipc'
import { ContextMenu, type MenuItem } from '../components/ui'
import { BlameModal } from '../features/lazy-monaco-views'
import { FileHistoryModal } from '../features/file-history/FileHistoryModal'
import { useExternalTools } from '../hooks/useExternalTools'
import { fileMenuReasons, type FileMenuReasons } from '../logic/file-menu-rules'
import { useAppStatusActions } from './AppStatusProvider'
import { useRequiredContext } from './context'
import { useGitActions } from './GitActionsProvider'
import { useHistoryActions } from './HistoryProvider'
import { useSession } from './RepoSessionProvider'

/** A file a menu was opened on. */
export interface FileTarget {
  path: string
  /** The commit the file is listed in (commit pane): offers blame at that commit. */
  sha?: string
  /** The first parent of that commit. */
  parentSha?: string
  /** That commit deleted the file: blame is offered at its parent instead. */
  deletedInCommit?: boolean
  /** The file exists in the work tree, as far as the list knows. For a file of a commit, the menu asks again. */
  inWorkTree: boolean
  /** Not committed yet: no history and no blame. */
  untracked?: boolean
  /** A submodule or nested repository: a folder with a history of its own, so no file history and no blame. */
  isRepository?: boolean
  /** A folder of a file tree: no file history, no blame, and nothing an editor opens. */
  isFolder?: boolean
  /** What the list itself offers for the file (Changes: stage, unstage, discard), shown first. */
  actions?: MenuItem[]
}

export interface FileMenu {
  openFileMenu: (target: FileTarget, point: { x: number; y: number }) => void
}

type FileDialog = { kind: 'history'; path: string } | { kind: 'blame'; path: string; rev: string | null } | null

const FileMenuContext = createContext<FileMenu | null>(null)

const IS_MAC = /Mac/.test(navigator.userAgent)

/** The list's own actions, file history, blame, Open in editor, copy path and Show in folder, for the file lists of the commit and Changes panes. */
export function FileMenuProvider({ children }: { children: React.ReactNode }): React.JSX.Element {
  const { activeRepo } = useSession()
  const { revealCommit } = useHistoryActions()
  const { copyText } = useAppStatusActions()
  const { openInEditor, openInTerminal, showInFolder } = useExternalTools()
  const { addNestedRepo } = useGitActions()
  const [menu, setMenu] = useState<{ target: FileTarget; x: number; y: number; now: WorkTreeFile | null } | null>(null)
  const [dialog, setDialog] = useState<FileDialog>(null)

  const repoPath = activeRepo?.path
  const openFileMenu = useCallback(
    (target: FileTarget, point: { x: number; y: number }): void => {
      setMenu({ target, ...point, now: null })
      if (!target.sha || !repoPath) return
      // A commit does not tell what became of the file since: deleted later, or back again.
      window.gitManager.history.workTreeFile(repoPath, target.path).then(
        (now) => setMenu((menu) => (menu?.target === target ? { ...menu, now } : menu)),
        // The list's guess stays; an item that cannot work then says why.
        () => undefined
      )
    },
    [repoPath]
  )
  const closeMenu = useCallback(() => setMenu(null), [])
  const closeDialog = useCallback(() => setDialog(null), [])

  const showInHistory = (sha: string): void => {
    setDialog(null)
    void revealCommit(sha)
  }

  const itemsFor = (target: FileTarget, now: WorkTreeFile | null): MenuItem[] => {
    const reasons = fileMenuReasons(target, now)
    const noFile = { disabled: !activeRepo || reasons.open !== undefined, reason: reasons.open }
    const items: MenuItem[] = [...(target.actions ?? [])]
    if (target.isRepository) {
      items.push({
        label: 'Add as repository',
        separatorBefore: true,
        ...noFile,
        onSelect: () => {
          if (activeRepo) void addNestedRepo(activeRepo.path, target.path)
        }
      })
    } else if (!target.isFolder) items.push(...historyItems(target, reasons))
    items.push(
      ...(target.isFolder
        ? []
        : [
            {
              label: 'Open in editor',
              separatorBefore: true,
              ...noFile,
              onSelect: () => {
                if (activeRepo) openInEditor(activeRepo.path, target.path)
              }
            }
          ]),
      ...(target.isRepository
        ? [
            {
              label: 'Open in terminal',
              ...noFile,
              onSelect: () => {
                if (activeRepo) openInTerminal(activeRepo.path, target.path)
              }
            }
          ]
        : []),
      {
        label: 'Copy path',
        separatorBefore: target.isFolder,
        onSelect: () => copyText(target.path, 'Path copied')
      },
      {
        label: IS_MAC ? 'Reveal in Finder' : 'Show in folder',
        ...noFile,
        onSelect: () => {
          if (activeRepo) showInFolder(activeRepo.path, target.path)
        }
      }
    )
    return items
  }

  const historyItems = (target: FileTarget, reasons: FileMenuReasons): MenuItem[] => {
    const items: MenuItem[] = [
      {
        label: 'File history',
        separatorBefore: true,
        disabled: reasons.history !== undefined,
        reason: reasons.history,
        onSelect: () => setDialog({ kind: 'history', path: target.path })
      },
      {
        label: 'Blame',
        disabled: reasons.blame !== undefined,
        reason: reasons.blame,
        onSelect: () => setDialog({ kind: 'blame', path: target.path, rev: null })
      }
    ]
    if (target.sha) {
      const rev = target.deletedInCommit ? (target.parentSha ?? null) : target.sha
      items.push({
        label: target.deletedInCommit ? 'Blame before this commit' : 'Blame at this commit',
        disabled: reasons.blameAtCommit !== undefined,
        reason: reasons.blameAtCommit,
        onSelect: () => setDialog({ kind: 'blame', path: target.path, rev })
      })
    }
    return items
  }

  const value = useMemo<FileMenu>(() => ({ openFileMenu }), [openFileMenu])

  return (
    <FileMenuContext.Provider value={value}>
      {children}
      {menu && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          ariaLabel={`Actions for ${menu.target.path}`}
          items={itemsFor(menu.target, menu.now)}
          onClose={closeMenu}
        />
      )}
      {dialog?.kind === 'history' && activeRepo && (
        <FileHistoryModal
          repoPath={activeRepo.path}
          path={dialog.path}
          onClose={closeDialog}
          onShowInHistory={showInHistory}
          onBlame={(path, sha) => setDialog({ kind: 'blame', path, rev: sha })}
        />
      )}
      {dialog?.kind === 'blame' && activeRepo && (
        <BlameModal
          key={`${dialog.path}@${dialog.rev ?? ''}`}
          repoPath={activeRepo.path}
          path={dialog.path}
          rev={dialog.rev}
          onClose={closeDialog}
          onShowInHistory={showInHistory}
          onFileHistory={(path) => setDialog({ kind: 'history', path })}
        />
      )}
    </FileMenuContext.Provider>
  )
}

export const useFileMenu = (): FileMenu => useRequiredContext(FileMenuContext, 'useFileMenu')
