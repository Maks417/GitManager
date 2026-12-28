import { MenuChannels, type MenuChannel } from './ipc/channels'

/** Groups of the Keyboard Shortcuts dialog, in order. */
export const SHORTCUT_GROUPS = [
  'General',
  'Sidebar',
  'History',
  'Changes',
  'Diff',
  'Merge editor',
  'Dialogs and lists'
] as const
export type ShortcutGroup = (typeof SHORTCUT_GROUPS)[number]

export interface Shortcut {
  id: string
  group: ShortcutGroup
  description: string
  /**
   * Written as Electron accelerators: key names joined with `+`, `CmdOrCtrl` for Ctrl or, on macOS, ⌘. More than
   * one when the description covers a pair ("next / previous") or several keys do the same.
   */
  keys: readonly string[]
  /** The keys on macOS, where they are not just the same ones. */
  macKeys?: readonly string[]
  /** The menu command the first of `keys` runs: the application menu takes its accelerator from here. */
  menu?: MenuChannel
}

/**
 * Every keyboard shortcut of the app. The application menu, the Keyboard Shortcuts dialog and the README tables
 * come from this list. Keys that are not menu accelerators are handled where they are used; a change there needs
 * a change here.
 */
export const SHORTCUTS = [
  { id: 'show-shortcuts', group: 'General', description: 'Show the keyboard shortcuts', keys: ['CmdOrCtrl+/'], menu: MenuChannels.shortcuts },
  { id: 'preferences', group: 'General', description: 'Open Preferences (Settings on macOS)', keys: ['CmdOrCtrl+,'], menu: MenuChannels.preferences },
  { id: 'view-history', group: 'General', description: 'Show History', keys: ['CmdOrCtrl+1'], menu: MenuChannels.viewHistory },
  { id: 'view-changes', group: 'General', description: 'Show Changes', keys: ['CmdOrCtrl+2'], menu: MenuChannels.viewChanges },
  { id: 'find', group: 'General', description: 'Go to the history search; in Changes, to the file filter', keys: ['CmdOrCtrl+F'], menu: MenuChannels.focusSearch },
  { id: 'new-repo', group: 'General', description: 'New repository', keys: ['CmdOrCtrl+N'], menu: MenuChannels.newRepo },
  { id: 'add-repo', group: 'General', description: 'Add a local repository', keys: ['CmdOrCtrl+O'], menu: MenuChannels.addRepo },
  { id: 'clone-repo', group: 'General', description: 'Clone a repository', keys: ['CmdOrCtrl+Shift+O'], menu: MenuChannels.cloneRepo },
  { id: 'fetch', group: 'General', description: 'Fetch', keys: ['CmdOrCtrl+Shift+F'], menu: MenuChannels.fetch },
  { id: 'pull', group: 'General', description: 'Pull', keys: ['CmdOrCtrl+Shift+L'], menu: MenuChannels.pull },
  { id: 'toggle-sidebar', group: 'General', description: 'Show or hide the sidebar', keys: ['CmdOrCtrl+B'], menu: MenuChannels.toggleSidebar },
  { id: 'toggle-dock', group: 'General', description: 'Dock the inspector at the bottom or on the right', keys: ['CmdOrCtrl+Shift+D'], menu: MenuChannels.toggleDock },
  { id: 'cycle-panes', group: 'General', description: 'Go to the next / previous part of the window: sidebar, history or changes, inspector, search', keys: ['F6', 'Shift+F6'] },
  { id: 'full-screen', group: 'General', description: 'Turn full screen on or off', keys: ['F11'], macKeys: ['Ctrl+Cmd+F', 'F11'] },
  { id: 'zoom', group: 'General', description: 'Zoom in / zoom out / actual size', keys: ['CmdOrCtrl+Plus', 'CmdOrCtrl+-', 'CmdOrCtrl+0'] },

  { id: 'find-branch', group: 'Sidebar', description: 'Filter branches and tags', keys: ['CmdOrCtrl+Shift+B'], menu: MenuChannels.findBranch },
  { id: 'sidebar-open', group: 'Sidebar', description: 'Open the repository, check out the branch, show the tag in History, or open or close the folder', keys: ['Enter'] },
  { id: 'sidebar-folder', group: 'Sidebar', description: 'Open / close a folder of branches or tags', keys: ['Right', 'Left'] },
  { id: 'rename-branch', group: 'Sidebar', description: 'Rename the branch', keys: ['F2'] },
  { id: 'branch-filter-clear', group: 'Sidebar', description: 'Clear the branch filter', keys: ['Esc'] },

  { id: 'commit-files', group: 'History', description: "Go from the commit list to the commit's files", keys: ['Enter'] },
  { id: 'commit-list', group: 'History', description: "Go back from the commit's files to the commit list", keys: ['Esc'] },
  { id: 'edit-commits-action', group: 'History', description: 'Edit commits: keep, reword, squash, fix up or drop the commit', keys: ['K', 'R', 'S', 'F', 'D'] },
  { id: 'edit-commits-move', group: 'History', description: 'Edit commits: move the commit up / down', keys: ['Alt+Up', 'Alt+Down'] },
  { id: 'search-suggestion-tip', group: 'History', description: 'Search suggestions: go to the tip of the branch', keys: ['Alt+Enter'] },
  { id: 'search-clear', group: 'History', description: 'Search box: close the suggestions, then clear the search', keys: ['Esc'] },

  { id: 'commit', group: 'Changes', description: 'Commit, from the commit message box', keys: ['CmdOrCtrl+Enter'] },
  { id: 'stage', group: 'Changes', description: 'Stage or unstage the file', keys: ['Enter'] },
  { id: 'check-file', group: 'Changes', description: 'Check or uncheck the file, or every file in the folder', keys: ['Space'] },
  { id: 'discard', group: 'Changes', description: "Discard the file's unstaged changes, after a confirmation", keys: ['Delete', 'Backspace'] },
  { id: 'file-filter-clear', group: 'Changes', description: 'Clear the file filter, then go back to the files', keys: ['Esc'] },

  { id: 'diff-change', group: 'Diff', description: 'Go to the next / previous change', keys: ['Alt+Down', 'Alt+Up'] },
  { id: 'diff-leave', group: 'Diff', description: 'Leave the diff, forwards / backwards', keys: ['Tab', 'Shift+Tab'] },

  { id: 'merge-conflict', group: 'Merge editor', description: 'Go to the next / previous conflict', keys: ['F7', 'Shift+F7'] },
  { id: 'merge-save', group: 'Merge editor', description: 'Save and stage the result', keys: ['CmdOrCtrl+S'] },
  { id: 'merge-undo', group: 'Merge editor', description: 'Undo the last edit or resolution', keys: ['CmdOrCtrl+Z'] },

  { id: 'list-move', group: 'Dialogs and lists', description: 'Move through commits, files, repositories, branches and menus', keys: ['Up', 'Down'] },
  { id: 'list-page', group: 'Dialogs and lists', description: 'Move a page up / down', keys: ['PageUp', 'PageDown'] },
  { id: 'list-ends', group: 'Dialogs and lists', description: 'Go to the first / last row', keys: ['Home', 'End'] },
  { id: 'file-folder', group: 'Dialogs and lists', description: 'File tree: open the folder or go into it / close it or go to its parent', keys: ['Right', 'Left'] },
  { id: 'file-folder-toggle', group: 'Dialogs and lists', description: 'File tree: open or close the folder', keys: ['Enter'] },
  { id: 'row-menu', group: 'Dialogs and lists', description: "Open the row's menu", keys: ['Shift+F10', 'Menu'], macKeys: ['Shift+F10'] },
  { id: 'dialog-confirm', group: 'Dialogs and lists', description: 'Confirm the dialog, unless it deletes or discards something', keys: ['Enter'] },
  { id: 'dialog-close', group: 'Dialogs and lists', description: 'Close the dialog or menu', keys: ['Esc'] },
  { id: 'resize', group: 'Dialogs and lists', description: 'Resize the focused divider or column edge (with Shift: bigger steps)', keys: ['Left', 'Right', 'Up', 'Down'] },
  { id: 'resize-ends', group: 'Dialogs and lists', description: 'Make it as small / as large as it goes', keys: ['Home', 'End'] }
] as const satisfies readonly Shortcut[]

export type ShortcutId = (typeof SHORTCUTS)[number]['id']

const ALL: readonly Shortcut[] = SHORTCUTS

export function shortcutKeys(shortcut: Shortcut, mac: boolean): readonly string[] {
  return (mac && shortcut.macKeys) || shortcut.keys
}

/** The accelerator of a menu command, if it has one. */
export function menuAccelerator(channel: MenuChannel): string | undefined {
  return ALL.find((shortcut) => shortcut.menu === channel)?.keys[0]
}

const CAPS: Record<string, string> = {
  Plus: '+',
  '-': '−',
  Up: '↑',
  Down: '↓',
  Left: '←',
  Right: '→',
  PageUp: 'Page Up',
  PageDown: 'Page Down'
}
const MAC_CAPS: Record<string, string> = { Ctrl: '⌃', Alt: '⌥', Shift: '⇧', Cmd: '⌘', Backspace: '⌫', Delete: '⌦' }
/** The order Apple writes modifiers in. */
const MAC_MODIFIERS = ['Ctrl', 'Alt', 'Shift', 'Cmd']

const SPOKEN: Record<string, string> = {
  Plus: 'Plus',
  '-': 'Minus',
  '/': 'Slash',
  Up: 'Up arrow',
  Down: 'Down arrow',
  Left: 'Left arrow',
  Right: 'Right arrow',
  PageUp: 'Page Up',
  PageDown: 'Page Down',
  Esc: 'Escape'
}
const MAC_SPOKEN: Record<string, string> = {
  Ctrl: 'Control',
  Alt: 'Option',
  Cmd: 'Command',
  Backspace: 'Delete',
  Delete: 'Forward Delete'
}

function keyNames(keys: string, mac: boolean): string[] {
  const names = keys.split('+').map((name) => (name === 'CmdOrCtrl' ? (mac ? 'Cmd' : 'Ctrl') : name))
  if (!mac) return names
  return [
    ...MAC_MODIFIERS.filter((modifier) => names.includes(modifier)),
    ...names.filter((name) => !MAC_MODIFIERS.includes(name))
  ]
}

/** One text per key cap: `Ctrl`, `Shift`, `F`; on macOS `⇧`, `⌘`, `F`. */
export function keyCaps(keys: string, mac: boolean): string[] {
  return keyNames(keys, mac).map((name) => (mac && MAC_CAPS[name]) || CAPS[name] || name)
}

/** For a tooltip: `Ctrl+Shift+F`, or `⇧⌘F` on macOS. */
export function formatKeys(keys: string, mac: boolean): string {
  return keyCaps(keys, mac).join(mac ? '' : '+')
}

/** For screen readers, which skip or misread the symbols: `Control+Down arrow`. */
export function spokenKeys(keys: string, mac: boolean): string {
  return keyNames(keys, mac)
    .map((name) => (mac && MAC_SPOKEN[name]) || SPOKEN[name] || name)
    .join('+')
}

/** The keys of one shortcut, for a tooltip. */
export function shortcutText(id: ShortcutId, mac: boolean): string {
  const shortcut = ALL.find((item) => item.id === id)
  return shortcut ? shortcutKeys(shortcut, mac).map((keys) => formatKeys(keys, mac)).join(' / ') : ''
}

export interface ShortcutSection {
  group: ShortcutGroup
  shortcuts: Shortcut[]
}

/**
 * The shortcuts by group, narrowed to those that contain every word of `query` in their description, group or
 * keys. Keys match as shown and as spelled out (`⌘F`, `cmd+f`, `command`). Groups with nothing left are dropped.
 */
export function shortcutSections(query: string, mac: boolean): ShortcutSection[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  const matches = (shortcut: Shortcut): boolean => {
    const keys = shortcutKeys(shortcut, mac).flatMap((k) => [
      formatKeys(k, mac),
      spokenKeys(k, mac),
      keyNames(k, mac).join('+')
    ])
    const text = [shortcut.group, shortcut.description, ...keys].join('\n').toLowerCase()
    return words.every((word) => text.includes(word))
  }
  return SHORTCUT_GROUPS.map((group) => ({
    group,
    shortcuts: ALL.filter((shortcut) => shortcut.group === group && matches(shortcut))
  })).filter((section) => section.shortcuts.length > 0)
}
