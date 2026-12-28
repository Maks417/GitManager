import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { AppPreferencesSchema } from '../src/shared/ipc'
import { LAYOUT_DEFAULTS } from '../src/shared/layout-defaults'
import * as storage from '../src/main/storage'

const electron = vi.hoisted(() => ({ userData: '' }))
vi.mock('electron', () => ({ app: { getPath: () => electron.userData }, safeStorage: {} }))

electron.userData = mkdtempSync(join(tmpdir(), 'gm-state-'))
const stateFile = (name: string): string => join(electron.userData, 'state', name)
const store = (name: string, value: unknown): void => writeFileSync(stateFile(name), JSON.stringify(value))
const stored = (name: string): unknown => JSON.parse(readFileSync(stateFile(name), 'utf8'))

/** What a profile without saved preferences gets. Spelled out: a default that is lost would not be noticed otherwise. */
const DEFAULTS = {
  theme: 'system',
  detailDock: 'bottom',
  fileListView: 'list',
  diffView: 'inline',
  diffWordWrap: false,
  diffIgnoreWhitespace: false,
  syntaxHighlighting: true,
  mergeEditorLayout: 'columns',
  historyFilter: 'all',
  sidebarCollapsed: false,
  branchesExpanded: true,
  remoteBranchesExpanded: false,
  tagsExpanded: false,
  worktreesExpanded: false,
  ...LAYOUT_DEFAULTS,
  liveStatusWatch: true,
  backgroundFetch: false,
  backgroundFetchMinutes: 15,
  externalEditor: null,
  externalTerminal: null,
  checkUpdatesOnStart: true
}

beforeEach(() => {
  rmSync(join(electron.userData, 'state'), { recursive: true, force: true })
  mkdirSync(join(electron.userData, 'state'))
})
afterAll(() => rmSync(electron.userData, { recursive: true, force: true }))

describe('stored preferences', () => {
  it('get every default when nothing usable is stored', () => {
    expect(storage.loadPreferences()).toStrictEqual(DEFAULTS)
    for (const junk of [[], null, 'dark', 3]) {
      store('preferences.json', junk)
      expect(storage.loadPreferences()).toStrictEqual(DEFAULTS)
    }
  })

  it('fall back one by one when every value has the wrong type', () => {
    for (const wrong of [{ a: 1 }, [], null]) {
      store('preferences.json', Object.fromEntries(Object.keys(DEFAULTS).map((key) => [key, wrong])))
      expect(storage.loadPreferences()).toStrictEqual(DEFAULTS)
    }
  })

  it('keep valid values, clamp sizes and drop unknown keys, also in the file saved next', () => {
    store('preferences.json', { theme: 'dark', sidebarWidth: -1, detailWidth: 1e300, externalEditor: 'C:/e.exe', later: { x: 1 } })
    const expected = { ...DEFAULTS, theme: 'dark', sidebarWidth: 140, detailWidth: 900, externalEditor: 'C:/e.exe' }
    expect(storage.loadPreferences()).toStrictEqual(expected)
    expect(storage.savePreferences({ historyFilter: 'current' })).toStrictEqual({ ...expected, historyFilter: 'current' })
    expect(stored('preferences.json')).toStrictEqual({ ...expected, historyFilter: 'current' })
  })

  it('fall back for sizes that are no finite number', () => {
    for (const sidebarWidth of [NaN, Infinity, -Infinity, '200', undefined]) {
      expect(AppPreferencesSchema.parse({ sidebarWidth })).toStrictEqual(DEFAULTS)
    }
  })
})

describe('stored repositories', () => {
  const repo = { id: 'C:/a', name: 'a', path: 'C:/a', currentBranch: null, remotes: [{ name: 'origin', url: 'u' }] }

  it('keep a missing worktreeOf missing and drop unknown keys at every level', () => {
    store('repositories.json', [{ ...repo, later: 1, remotes: [{ name: 'origin', url: 'u', later: 1 }] }, { ...repo, worktreeOf: null }])
    expect(storage.loadRepositories()).toStrictEqual([repo, { ...repo, worktreeOf: null }])
  })

  it('are an empty list when the file holds something else', () => {
    store('repositories.json', { '0': repo })
    expect(storage.loadRepositories()).toEqual([])
  })
})

describe('stored accounts', () => {
  const account = { id: 'github:1', provider: 'github', username: 'octo', displayName: 'Octo', host: 'github.com' }

  it('keep the token fields, drop unknown keys, and leave out entries that do not fit', () => {
    const full = {
      ...account, avatarUrl: 'https://x/a.png', baseUrl: 'https://x', secureStorage: true,
      tokenEnc: 'dG9r', tokenScheme: 'safeStorage', authUser: 'me@example.com'
    }
    const { host: _host, ...noHost } = account
    store('accounts.json', [
      account, { ...full, later: 1 },
      { ...account, provider: 'sourcehut' }, { ...account, tokenScheme: 'rot13' }, { ...account, avatarUrl: null }, noHost, null, 'x', []
    ])
    expect(storage.loadAccounts()).toStrictEqual([account, full])
  })
})

describe('stored window state', () => {
  const bounds = { x: -8, y: 0, width: 1200, height: 800 }
  const display = { id: 2528732444, workArea: { x: 0, y: 0, width: 1920, height: 1040 } }

  it('survives a round trip', () => {
    const state = { maximized: true, fullScreen: false, bounds, display }
    storage.saveWindowState(state)
    expect(stored('window.json')).toStrictEqual(state)
    expect(storage.loadWindowState()).toStrictEqual(state)
  })

  it('drops each damaged part on its own', () => {
    const damaged = [
      { ...bounds, width: 0 }, { ...bounds, height: -5 }, { ...bounds, x: 1.5 }, { ...bounds, x: '1' },
      { x: 0, y: 0, width: 5 }, [], null, 'x'
    ]
    for (const part of damaged) {
      store('window.json', { maximized: true, fullScreen: 'no', bounds: part, display })
      expect(storage.loadWindowState()).toEqual({ maximized: true, fullScreen: false, display })
      store('window.json', { maximized: null, bounds, display: { id: 1, workArea: part } })
      expect(storage.loadWindowState()).toEqual({ maximized: false, fullScreen: false, bounds })
    }
    store('window.json', { bounds: { ...bounds, later: 1 }, later: 1 })
    expect(storage.loadWindowState()).toEqual({ maximized: false, fullScreen: false, bounds })
  })
})
