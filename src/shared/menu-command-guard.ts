import { MenuChannels, type MenuChannel } from './ipc/channels'
import type { MenuState } from './ipc/schemas'

interface MenuCommandRule {
  /** Acts on the active repository, or on a part of the window that only exists with one. */
  needsRepo: boolean
  /** Safe while a dialog is open. */
  behindModal: boolean
  /** Opens the host's page for a new pull request, which only some branches have. */
  needsRequestPage?: true
}

/**
 * When each menu command may run. The native menu and its shortcuts work whatever the window shows, so the
 * renderer decides. The main process uses the same rules to disable menu items (`setMenuState`), a moment later.
 *
 * Behind a dialog only the display toggles run: they change how things look, not the repository, the
 * selection or the focus, and a dialog with a diff in it (Compare, file history) follows them. Everything
 * else would open a second dialog on top, change the view or the repository unseen, or move focus out of
 * the dialog.
 *
 * Without a repository those toggles still save the preference. Git Identity needs a repository although it
 * can save globally: the dialog reads and writes the identity through one. The commands that need Git
 * itself (new, add, clone) run without it, because they show the "Git was not found" message.
 */
const RULES: Record<MenuChannel, MenuCommandRule> = {
  [MenuChannels.newRepo]: { needsRepo: false, behindModal: false },
  [MenuChannels.addRepo]: { needsRepo: false, behindModal: false },
  [MenuChannels.cloneRepo]: { needsRepo: false, behindModal: false },
  [MenuChannels.accounts]: { needsRepo: false, behindModal: false },
  [MenuChannels.preferences]: { needsRepo: false, behindModal: false },
  [MenuChannels.identity]: { needsRepo: true, behindModal: false },
  [MenuChannels.remotes]: { needsRepo: true, behindModal: false },
  [MenuChannels.compare]: { needsRepo: true, behindModal: false },
  [MenuChannels.recovery]: { needsRepo: true, behindModal: false },
  [MenuChannels.openRepoInEditor]: { needsRepo: true, behindModal: false },
  [MenuChannels.openInTerminal]: { needsRepo: true, behindModal: false },
  [MenuChannels.createBranch]: { needsRepo: true, behindModal: false },
  [MenuChannels.merge]: { needsRepo: true, behindModal: false },
  [MenuChannels.rebase]: { needsRepo: true, behindModal: false },
  [MenuChannels.focusSearch]: { needsRepo: true, behindModal: false },
  [MenuChannels.fetch]: { needsRepo: true, behindModal: false },
  [MenuChannels.pull]: { needsRepo: true, behindModal: false },
  [MenuChannels.push]: { needsRepo: true, behindModal: false },
  [MenuChannels.createRequest]: { needsRepo: true, behindModal: false, needsRequestPage: true },
  [MenuChannels.updates]: { needsRepo: false, behindModal: false },
  [MenuChannels.shortcuts]: { needsRepo: false, behindModal: false },
  [MenuChannels.about]: { needsRepo: false, behindModal: false },
  [MenuChannels.viewHistory]: { needsRepo: true, behindModal: false },
  [MenuChannels.viewChanges]: { needsRepo: true, behindModal: false },
  [MenuChannels.toggleDock]: { needsRepo: false, behindModal: true },
  [MenuChannels.toggleDiffView]: { needsRepo: false, behindModal: true },
  [MenuChannels.toggleSyntaxHighlighting]: { needsRepo: false, behindModal: true },
  [MenuChannels.toggleSidebar]: { needsRepo: false, behindModal: true },
  // The filter box is in the sidebar, which only shows with a repository.
  [MenuChannels.findBranch]: { needsRepo: true, behindModal: false },
  [MenuChannels.newWorktree]: { needsRepo: true, behindModal: false }
}

export function canRunMenuCommand(channel: MenuChannel, { hasRepo, modalOpen, requestNoun }: MenuState): boolean {
  const rule = RULES[channel]
  return (hasRepo || !rule.needsRepo) && (!modalOpen || rule.behindModal) && (Boolean(requestNoun) || !rule.needsRequestPage)
}
