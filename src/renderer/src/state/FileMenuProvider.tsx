import { createContext, useCallback, useMemo, useState } from 'react'
import type React from 'react'
import { ContextMenu, type MenuItem } from '../components/ui'
import { BlameModal } from '../features/lazy-monaco-views'
import { FileHistoryModal } from '../features/file-history/FileHistoryModal'
import { useExternalTools } from '../hooks/useExternalTools'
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
  /** That commit deleted the file, so there is nothing to blame there. */
  deletedInCommit?: boolean
  /** The file exists in the work tree, as far as the list knows: offers blame of it, Open in editor and Show in folder. */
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
  const [menu, setMenu] = useState<{ target: FileTarget; x: number; y: number } | null>(null)
  const [dialog, setDialog] = useState<FileDialog>(null)

  const openFileMenu = useCallback((target: FileTarget, point: { x: number; y: number }): void => {
    setMenu({ target, ...point })
  }, [])
  const closeMenu = useCallback(() => setMenu(null), [])
  const closeDialog = useCallback(() => setDialog(null), [])

  const showInHistory = (sha: string): void => {
    setDialog(null)
    void revealCommit(sha)
  }

  const itemsFor = (target: FileTarget): MenuItem[] => {
    const items: MenuItem[] = [...(target.actions ?? [])]
    if (target.isRepository) {
      items.push({
        label: 'Add as repository',
        separatorBefore: true,
        disabled: !target.inWorkTree || !activeRepo,
        onSelect: () => {
          if (activeRepo) void addNestedRepo(activeRepo.path, target.path)
        }
      })
    } else if (!target.isFolder) items.push(...historyItems(target))
    items.push(
      ...(target.isFolder
        ? []
        : [
            {
              label: 'Open in editor',
              separatorBefore: true,
              disabled: !target.inWorkTree || !activeRepo,
              onSelect: () => {
                if (activeRepo) openInEditor(activeRepo.path, target.path)
              }
            }
          ]),
      ...(target.isRepository
        ? [
            {
              label: 'Open in terminal',
              disabled: !target.inWorkTree || !activeRepo,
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
        disabled: !target.inWorkTree || !activeRepo,
        onSelect: () => {
          if (activeRepo) showInFolder(activeRepo.path, target.path)
        }
      }
    )
    return items
  }

  const historyItems = (target: FileTarget): MenuItem[] => {
    const items: MenuItem[] = [
      {
        label: 'File history',
        separatorBefore: true,
        disabled: target.untracked,
        onSelect: () => setDialog({ kind: 'history', path: target.path })
      },
      {
        label: 'Blame',
        disabled: target.untracked || !target.inWorkTree,
        onSelect: () => setDialog({ kind: 'blame', path: target.path, rev: null })
      }
    ]
    if (target.sha) {
      const sha = target.sha
      items.push({
        label: 'Blame at this commit',
        disabled: target.deletedInCommit,
        onSelect: () => setDialog({ kind: 'blame', path: target.path, rev: sha })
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
          items={itemsFor(menu.target)}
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
