import { keyCaps, SHORTCUTS, type Shortcut } from '../../src/shared/shortcuts'

const row = (shortcut: Shortcut): string => {
  const keys = shortcut.keys.map((chord) => keyCaps(chord, false).map((cap) => `<kbd>${cap}</kbd>`).join('+'))
  return `| ${keys.join(' / ')} | ${shortcut.group} | ${shortcut.description} |`
}

const table = (shortcuts: Shortcut[]): string => ['| Key | Where | Does |', '|---|---|---|', ...shortcuts.map(row)].join('\n')

const usesCtrl = (shortcut: Shortcut): boolean => shortcut.keys.some((chord) => chord.startsWith('CmdOrCtrl+'))

/** The two tables of the README's Keyboard section: the shortcuts with Ctrl (⌘ on macOS), then the others. */
export function expectedReadmeTables(): string[] {
  const all: readonly Shortcut[] = SHORTCUTS
  return [table(all.filter(usesCtrl)), table(all.filter((shortcut) => !usesCtrl(shortcut)))]
}

/** The tables found in the README's Keyboard section. */
export function readmeTables(readme: string): string[] {
  const section = readme.replace(/\r\n/g, '\n').split(/^## /m).find((part) => part.startsWith('Keyboard\n')) ?? ''
  return section.match(/(?:^\|.*\n)+/gm)?.map((found) => found.trimEnd()) ?? []
}
