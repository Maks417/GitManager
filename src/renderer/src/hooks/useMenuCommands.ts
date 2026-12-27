import { useEffect, useEffectEvent } from 'react'
import { MenuChannels, type MenuChannel } from '@shared/ipc/channels'
import { canRunMenuCommand } from '@shared/menu-command-guard'
import { openModals } from '../logic/modal-stack'
import { focusChangesFilter } from '../features/changes/ChangesFilterBox'
import { focusBranchFilter } from '../shell/BranchFilterBox'
import { useExternalTools } from './useExternalTools'
import { useRequestPage } from './useRequestPage'
import { useDialogActions } from '../state/DialogsProvider'
import { useGitActions } from '../state/GitActionsProvider'
import { useHistoryActions } from '../state/HistoryProvider'
import { useSession } from '../state/RepoSessionProvider'
import { useLayoutPrefsState } from '../state/LayoutProvider'
import { useWorkingTreeActions } from '../state/WorkingTreeProvider'

/** Runs the commands the application menu (File, View, Repository, Help) sends from the main process. */
export function useMenuCommands(): void {
  const { openDialog, openWorktreeDialog } = useDialogActions()
  const { activeRepo, currentBranch } = useSession()
  const requestPage = useRequestPage(currentBranch)
  const { addRepo, openClone, openNewRepo, runSync } = useGitActions()
  const { openInEditor, openInTerminal, openLink } = useExternalTools()
  const { searchInputRef } = useHistoryActions()
  const { goHistory, selectWorkingCopy } = useWorkingTreeActions()
  const { toggleDiffView, toggleDock, toggleSidebar, sidebarCollapsed, setSyntaxHighlighting, syntaxHighlighting } =
    useLayoutPrefsState()

  // The menu is subscribed once; each command runs with the state of the latest render.
  const runCommand = useEffectEvent((channel: MenuChannel): void => {
    if (!canRunMenuCommand(channel, {
      hasRepo: Boolean(activeRepo),
      modalOpen: !openModals.isEmpty(),
      requestNoun: requestPage?.noun
    })) return
    const commands: Record<MenuChannel, () => void> = {
      [MenuChannels.newRepo]: openNewRepo,
      [MenuChannels.addRepo]: () => void addRepo(),
      [MenuChannels.cloneRepo]: openClone,
      [MenuChannels.accounts]: () => openDialog('accounts'),
      [MenuChannels.preferences]: () => openDialog('preferences'),
      [MenuChannels.identity]: () => openDialog('identity'),
      [MenuChannels.remotes]: () => openDialog('remotes'),
      [MenuChannels.compare]: () => openDialog('compare'),
      [MenuChannels.recovery]: () => openDialog('recovery'),
      [MenuChannels.openRepoInEditor]: () => {
        if (activeRepo) openInEditor(activeRepo.path)
      },
      [MenuChannels.openInTerminal]: () => {
        if (activeRepo) openInTerminal(activeRepo.path)
      },
      [MenuChannels.createBranch]: () => openDialog('createBranch'),
      [MenuChannels.merge]: () => openDialog('mergePick'),
      [MenuChannels.rebase]: () => openDialog('rebasePick'),
      [MenuChannels.focusSearch]: () => {
        // The Changes view has its own filter; with nothing to filter, the history search takes focus.
        if (!focusChangesFilter()) searchInputRef.current?.focus()
      },
      [MenuChannels.fetch]: () => void runSync('fetch'),
      [MenuChannels.pull]: () => void runSync('pull'),
      [MenuChannels.push]: () => void runSync('push'),
      [MenuChannels.createRequest]: () => {
        if (requestPage) openLink(requestPage.url)
      },
      [MenuChannels.updates]: () => openDialog('updates'),
      [MenuChannels.shortcuts]: () => openDialog('shortcuts'),
      [MenuChannels.about]: () => openDialog('about'),
      [MenuChannels.viewHistory]: goHistory,
      [MenuChannels.viewChanges]: selectWorkingCopy,
      [MenuChannels.toggleDock]: toggleDock,
      [MenuChannels.toggleDiffView]: toggleDiffView,
      [MenuChannels.toggleSyntaxHighlighting]: () => setSyntaxHighlighting(!syntaxHighlighting),
      [MenuChannels.toggleSidebar]: toggleSidebar,
      [MenuChannels.findBranch]: () => {
        // A collapsed sidebar has no filter box: it takes focus once the sidebar shows it.
        if (sidebarCollapsed) toggleSidebar()
        focusBranchFilter()
      },
      [MenuChannels.newWorktree]: () => {
        if (activeRepo) openWorktreeDialog({ repoPath: activeRepo.path, source: { kind: 'new' } })
      }
    }
    commands[channel]()
  })

  useEffect(() => {
    if (!window.gitManagerMenu) return
    const offs = Object.values(MenuChannels).map((channel) =>
      window.gitManagerMenu.on(channel, () => runCommand(channel))
    )
    return () => offs.forEach((off) => off())
  }, [])
}
