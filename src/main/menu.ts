import { BrowserWindow, Menu, app } from 'electron'
import { IpcChannels, MenuChannels, type MenuChannel, type MenuState } from '@shared/ipc'
import { describeThrown, log } from '@shared/log'
import { canRunMenuCommand } from '@shared/menu-command-guard'
import { menuAccelerator } from '@shared/shortcuts'
import { copyDiagnostics, openLogsFolder } from './diagnostics'
import { checkForUpdates } from './updater'

function sendMenu(channel: string): void {
  BrowserWindow.getFocusedWindow()?.webContents.send(channel)
}

/** A menu item's id (its channel), its accelerator from the shortcut list, and the command it sends. */
function command(channel: MenuChannel): Pick<Electron.MenuItemConstructorOptions, 'id' | 'accelerator' | 'click'> {
  const accelerator = menuAccelerator(channel)
  return { id: channel, ...(accelerator ? { accelerator } : {}), click: () => sendMenu(channel) }
}

const NOTHING_OPEN: MenuState = { hasRepo: false, modalOpen: false }

/** The word of the host shown last. A menu item's label cannot change, so another word needs a new menu. */
let requestNoun: NonNullable<MenuState['requestNoun']> = 'pull request'

/**
 * Disables the items the window would ignore in this state. The window still checks each command itself. The
 * macOS app menu's About has no id, so it stays as it is.
 */
export function setMenuState(state: MenuState): void {
  if (state.requestNoun && state.requestNoun !== requestNoun) {
    requestNoun = state.requestNoun
    buildAppMenu()
  }
  const menu = Menu.getApplicationMenu()
  if (!menu) return
  for (const channel of Object.values(MenuChannels)) {
    const item = menu.getMenuItemById(channel)
    if (item) item.enabled = canRunMenuCommand(channel, state)
  }
}

export function resetMenuState(): void {
  setMenuState(NOTHING_OPEN)
}

/** Every window: none may have the focus by the time Git has answered. */
async function copyDiagnosticsAndTell(): Promise<void> {
  let failure: string | null = null
  try {
    await copyDiagnostics()
  } catch (err) {
    log('warn', 'The diagnostics could not be copied', describeThrown(err))
    failure = describeThrown(err).error
  }
  for (const win of BrowserWindow.getAllWindows()) win.webContents.send(IpcChannels.app.onDiagnosticsCopied, failure)
}

export function buildAppMenu(): void {
  const isMac = process.platform === 'darwin'

  const template: Electron.MenuItemConstructorOptions[] = [
    ...(isMac
      ? [
          {
            label: app.name,
            submenu: [
              {
                label: 'About',
                click: () => sendMenu(MenuChannels.about)
              },
              { type: 'separator' as const },
              { label: 'Settings…', ...command(MenuChannels.preferences) },
              { type: 'separator' as const },
              { role: 'services' as const },
              { type: 'separator' as const },
              { role: 'hide' as const },
              { role: 'hideOthers' as const },
              { role: 'unhide' as const },
              { type: 'separator' as const },
              { role: 'quit' as const }
            ]
          }
        ]
      : []),
    {
      label: 'File',
      submenu: [
        {
          label: 'New Repository',
          ...command(MenuChannels.newRepo)
        },
        {
          label: 'Add Local Repository',
          ...command(MenuChannels.addRepo)
        },
        {
          label: 'Clone Repository',
          ...command(MenuChannels.cloneRepo)
        },
        { type: 'separator' },
        {
          label: 'Accounts',
          ...command(MenuChannels.accounts)
        },
        // On macOS it is in the application menu, as Settings…
        ...(!isMac
          ? [
              { label: 'Preferences…', ...command(MenuChannels.preferences) }
            ]
          : []),
        { type: 'separator' },
        isMac ? { role: 'close' } : { role: 'quit' }
      ]
    },
    // Required on macOS: without an Edit menu, Cmd+C / Cmd+V / Cmd+A / Cmd+Z do nothing in text inputs.
    { role: 'editMenu' },
    {
      label: 'View',
      submenu: [
        {
          label: 'History',
          ...command(MenuChannels.viewHistory)
        },
        {
          label: 'Changes',
          ...command(MenuChannels.viewChanges)
        },
        { type: 'separator' },
        {
          label: 'Find in History or Changes',
          ...command(MenuChannels.focusSearch)
        },
        {
          label: 'Toggle Inspector Dock',
          ...command(MenuChannels.toggleDock)
        },
        {
          label: 'Toggle Side-by-Side Diff',
          ...command(MenuChannels.toggleDiffView)
        },
        {
          label: 'Toggle Syntax Colors',
          ...command(MenuChannels.toggleSyntaxHighlighting)
        },
        {
          label: 'Toggle Sidebar',
          ...command(MenuChannels.toggleSidebar)
        },
        {
          label: 'Find Branch',
          ...command(MenuChannels.findBranch)
        },
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' }
      ]
    },
    {
      label: 'Repository',
      submenu: [
        { label: 'Manage Remotes', ...command(MenuChannels.remotes) },
        { label: 'Compare References', ...command(MenuChannels.compare) },
        { label: 'Recovery', ...command(MenuChannels.recovery) },
        { label: 'New Worktree…', ...command(MenuChannels.newWorktree) },
        { type: 'separator' },
        { label: 'Open Repository in Editor', ...command(MenuChannels.openRepoInEditor) },
        { label: 'Open in Terminal', ...command(MenuChannels.openInTerminal) },
        { type: 'separator' },
        {
          label: 'Fetch',
          ...command(MenuChannels.fetch)
        },
        {
          label: 'Pull',
          ...command(MenuChannels.pull)
        },
        {
          // No accelerator on purpose: Ctrl/Cmd+Shift+P is the command palette in most editors,
          // and a push publishes commits.
          label: 'Push',
          ...command(MenuChannels.push)
        },
        {
          label: requestNoun === 'merge request' ? 'Create Merge Request…' : 'Create Pull Request…',
          ...command(MenuChannels.createRequest)
        },
        { type: 'separator' },
        {
          label: 'New Branch',
          ...command(MenuChannels.createBranch)
        },
        {
          label: 'Merge',
          ...command(MenuChannels.merge)
        },
        {
          label: 'Rebase onto',
          ...command(MenuChannels.rebase)
        },
        { type: 'separator' },
        {
          label: 'Git Identity',
          ...command(MenuChannels.identity)
        }
      ]
    },
    ...(isMac ? [{ role: 'windowMenu' as const }] : []),
    {
      label: 'Help',
      submenu: [
        { label: 'Keyboard Shortcuts', ...command(MenuChannels.shortcuts) },
        { type: 'separator' },
        {
          label: 'Check for Updates',
          id: MenuChannels.updates,
          click: () => {
            void checkForUpdates()
            sendMenu(MenuChannels.updates)
          }
        },
        { type: 'separator' },
        { label: 'Open Logs Folder', click: () => void openLogsFolder() },
        { label: 'Copy Diagnostics', click: () => void copyDiagnosticsAndTell() },
        ...(!isMac
          ? [
              { type: 'separator' as const },
              {
                label: 'About',
                ...command(MenuChannels.about)
              }
            ]
          : [])
      ]
    }
  ]

  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
  resetMenuState()
}
