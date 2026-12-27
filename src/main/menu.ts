import { BrowserWindow, Menu, app } from 'electron'
import { IpcChannels, MenuChannels } from '@shared/ipc'
import { copyDiagnostics, openLogsFolder } from './diagnostics'
import { checkForUpdates } from './updater'

function sendMenu(channel: string): void {
  BrowserWindow.getFocusedWindow()?.webContents.send(channel)
}

/** Every window: none may have the focus by the time Git has answered. */
async function copyDiagnosticsAndTell(): Promise<void> {
  await copyDiagnostics()
  for (const win of BrowserWindow.getAllWindows()) win.webContents.send(IpcChannels.app.onDiagnosticsCopied)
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
          accelerator: 'CmdOrCtrl+N',
          click: () => sendMenu(MenuChannels.newRepo)
        },
        {
          label: 'Add Local Repository',
          accelerator: 'CmdOrCtrl+O',
          click: () => sendMenu(MenuChannels.addRepo)
        },
        {
          label: 'Clone Repository',
          accelerator: 'CmdOrCtrl+Shift+O',
          click: () => sendMenu(MenuChannels.cloneRepo)
        },
        { type: 'separator' },
        {
          label: 'Accounts',
          click: () => sendMenu(MenuChannels.accounts)
        },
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
          accelerator: 'CmdOrCtrl+1',
          click: () => sendMenu(MenuChannels.viewHistory)
        },
        {
          label: 'Changes',
          accelerator: 'CmdOrCtrl+2',
          click: () => sendMenu(MenuChannels.viewChanges)
        },
        { type: 'separator' },
        {
          label: 'Find in History or Changes',
          accelerator: 'CmdOrCtrl+F',
          click: () => sendMenu(MenuChannels.focusSearch)
        },
        {
          label: 'Toggle Inspector Dock',
          accelerator: 'CmdOrCtrl+Shift+D',
          click: () => sendMenu(MenuChannels.toggleDock)
        },
        {
          label: 'Toggle Side-by-Side Diff',
          click: () => sendMenu(MenuChannels.toggleDiffView)
        },
        {
          label: 'Toggle Syntax Colors',
          click: () => sendMenu(MenuChannels.toggleSyntaxHighlighting)
        },
        {
          label: 'Toggle Sidebar',
          accelerator: 'CmdOrCtrl+B',
          click: () => sendMenu(MenuChannels.toggleSidebar)
        },
        {
          label: 'Find Branch',
          accelerator: 'CmdOrCtrl+Shift+B',
          click: () => sendMenu(MenuChannels.findBranch)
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
        { label: 'Manage Remotes', click: () => sendMenu(MenuChannels.remotes) },
        { label: 'Compare References', click: () => sendMenu(MenuChannels.compare) },
        { label: 'Recovery', click: () => sendMenu(MenuChannels.recovery) },
        { label: 'New Worktree…', click: () => sendMenu(MenuChannels.newWorktree) },
        { type: 'separator' },
        {
          label: 'Fetch',
          accelerator: 'CmdOrCtrl+Shift+F',
          click: () => sendMenu(MenuChannels.fetch)
        },
        {
          label: 'Pull',
          accelerator: 'CmdOrCtrl+Shift+L',
          click: () => sendMenu(MenuChannels.pull)
        },
        {
          // No accelerator on purpose: Ctrl/Cmd+Shift+P is the command palette in most editors,
          // and a push publishes commits.
          label: 'Push',
          click: () => sendMenu(MenuChannels.push)
        },
        { type: 'separator' },
        {
          label: 'New Branch',
          click: () => sendMenu(MenuChannels.createBranch)
        },
        {
          label: 'Merge',
          click: () => sendMenu(MenuChannels.merge)
        },
        {
          label: 'Rebase onto',
          click: () => sendMenu(MenuChannels.rebase)
        },
        { type: 'separator' },
        {
          label: 'Git Identity',
          click: () => sendMenu(MenuChannels.identity)
        }
      ]
    },
    ...(isMac ? [{ role: 'windowMenu' as const }] : []),
    {
      label: 'Help',
      submenu: [
        {
          label: 'Check for Updates',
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
                click: () => sendMenu(MenuChannels.about)
              }
            ]
          : [])
      ]
    }
  ]

  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}
