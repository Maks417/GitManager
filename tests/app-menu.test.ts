import type { MenuItemConstructorOptions } from 'electron'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { IpcChannels, MenuChannels, type MenuChannel } from '../src/shared/ipc'
import { canRunMenuCommand } from '../src/shared/menu-command-guard'
import { copyDiagnostics } from '../src/main/diagnostics'
import { buildAppMenu, resetMenuState, setMenuState } from '../src/main/menu'

type Item = MenuItemConstructorOptions & { enabled: boolean }

const electron = vi.hoisted(() => ({ items: [] as unknown[], send: vi.fn(), windows: [] as unknown[] }))
vi.mock('electron', () => ({
  app: { name: 'Git Manager' },
  BrowserWindow: { getFocusedWindow: () => ({ webContents: { send: electron.send } }), getAllWindows: () => electron.windows },
  Menu: {
    buildFromTemplate: (template: MenuItemConstructorOptions[]) => {
      const flatten = (list: MenuItemConstructorOptions[]): Item[] =>
        list.flatMap((item) => [
          { enabled: true, ...item },
          ...(Array.isArray(item.submenu) ? flatten(item.submenu) : [])
        ])
      return flatten(template)
    },
    setApplicationMenu: (items: unknown[]) => {
      electron.items = items
    },
    getApplicationMenu: () => ({
      getMenuItemById: (id: string) => items().find((item) => item.id === id) ?? null
    })
  }
}))
vi.mock('../src/main/diagnostics', () => ({ copyDiagnostics: vi.fn(), openLogsFolder: vi.fn() }))
vi.mock('../src/main/updater', () => ({ checkForUpdates: vi.fn() }))

const items = (): Item[] => electron.items as Item[]
const byId = (id: string): Item | undefined => items().find((item) => item.id === id)
const channels = Object.values(MenuChannels)

const platform = process.platform
const buildOn = (name: NodeJS.Platform): void => {
  Object.defineProperty(process, 'platform', { value: name })
  buildAppMenu()
}
afterEach(() => void Object.defineProperty(process, 'platform', { value: platform }))

describe.each(['win32', 'linux', 'darwin'] as const)('application menu on %s', (name) => {
  // On macOS About is in the app menu, which is never disabled.
  const managed = channels.filter((channel) => name !== 'darwin' || channel !== MenuChannels.about)

  it('has one item per command, with the channel as its id', () => {
    buildOn(name)
    const ids = items().flatMap((item) => (item.id ? [item.id] : []))
    expect([...ids].sort()).toEqual([...managed].sort())
  })

  it('sends the channel when clicked', () => {
    buildOn(name)
    for (const channel of managed) {
      electron.send.mockClear()
      ;(byId(channel)?.click as () => void)()
      expect(electron.send.mock.calls).toEqual([[channel]])
    }
  })

  it('has these accelerators', () => {
    buildOn(name)
    expect(Object.fromEntries(items().flatMap((item) => (item.accelerator ? [[item.id, item.accelerator]] : [])))).toEqual({
      [MenuChannels.newRepo]: 'CmdOrCtrl+N',
      [MenuChannels.addRepo]: 'CmdOrCtrl+O',
      [MenuChannels.cloneRepo]: 'CmdOrCtrl+Shift+O',
      [MenuChannels.preferences]: 'CmdOrCtrl+,',
      [MenuChannels.viewHistory]: 'CmdOrCtrl+1',
      [MenuChannels.viewChanges]: 'CmdOrCtrl+2',
      [MenuChannels.focusSearch]: 'CmdOrCtrl+F',
      [MenuChannels.toggleDock]: 'CmdOrCtrl+Shift+D',
      [MenuChannels.toggleSidebar]: 'CmdOrCtrl+B',
      [MenuChannels.findBranch]: 'CmdOrCtrl+Shift+B',
      [MenuChannels.fetch]: 'CmdOrCtrl+Shift+F',
      [MenuChannels.pull]: 'CmdOrCtrl+Shift+L',
      [MenuChannels.shortcuts]: 'CmdOrCtrl+/'
    })
  })

  it('enables exactly what the window would run', () => {
    buildOn(name)
    const enabled = (): MenuChannel[] => managed.filter((channel) => byId(channel)?.enabled)
    const expected = (hasRepo: boolean, modalOpen: boolean): MenuChannel[] =>
      managed.filter((channel) => canRunMenuCommand(channel, { hasRepo, modalOpen }))

    // Before the window has reported anything.
    expect(enabled()).toEqual(expected(false, false))
    for (const hasRepo of [true, false]) {
      for (const modalOpen of [true, false]) {
        setMenuState({ hasRepo, modalOpen })
        expect(enabled()).toEqual(expected(hasRepo, modalOpen))
      }
    }
    setMenuState({ hasRepo: true, modalOpen: true })
    resetMenuState()
    expect(enabled()).toEqual(expected(false, false))
  })

  it('uses the word of the host for a pull request', () => {
    buildOn(name)
    const open = { hasRepo: true, modalOpen: false }
    setMenuState({ ...open, requestNoun: 'merge request' })
    expect(byId(MenuChannels.createRequest)).toMatchObject({ label: 'Create Merge Request…', enabled: true })
    // The menu was built anew; the rest of it still follows the window.
    expect(byId(MenuChannels.fetch)?.enabled).toBe(true)
    setMenuState({ ...open, requestNoun: null })
    expect(byId(MenuChannels.createRequest)).toMatchObject({ label: 'Create Merge Request…', enabled: false })
    setMenuState({ ...open, requestNoun: 'pull request' })
    expect(byId(MenuChannels.createRequest)).toMatchObject({ label: 'Create Pull Request…', enabled: true })
  })

  it('leaves every other item alone', () => {
    buildOn(name)
    setMenuState({ hasRepo: false, modalOpen: true })
    expect(items().filter((item) => !item.id && !item.enabled)).toEqual([])
  })
})

describe('Copy Diagnostics', () => {
  afterEach(() => void (electron.windows = []))

  it.each([
    ['says so once the text is on the clipboard', undefined, null],
    ['says why it is not', new Error('clipboard is locked'), 'clipboard is locked']
  ])('%s', async (_name, error, told) => {
    const send = vi.fn()
    electron.windows = [{ webContents: { send } }]
    if (error) vi.mocked(copyDiagnostics).mockRejectedValueOnce(error)
    buildAppMenu()
    ;(items().find((item) => item.label === 'Copy Diagnostics')?.click as () => void)()
    await vi.waitFor(() => expect(send).toHaveBeenCalled())
    expect(send.mock.calls).toEqual([[IpcChannels.app.onDiagnosticsCopied, told]])
  })
})
