# Feature: Keyboard shortcuts & menu

## Purpose

Find any shortcut without leaving the app, and see in the menu which commands can run right now.

## User flow

1. **Help → Keyboard Shortcuts**, or Ctrl+/ (⌘/ on macOS), opens a dialog with every shortcut, grouped by where it works, with the keys of the current platform. It needs no repository.
2. The filter has the focus. It matches words in any order in the action, the group and the keys (`merge conflict`, `ctrl+shift+f`, `⌘F`). ↓ or Page Down goes on to the list, where the arrow and page keys scroll. Escape closes the dialog.
3. Menu items that cannot run are disabled: commands on a repository while none is open, and everything but the display toggles while a dialog is open.

## Changing a shortcut

[`shortcuts.ts`](../../src/shared/shortcuts.ts) is the list. An entry with `menu` sets that menu item's accelerator. The other keys are handled where they are used, so change the handler and the entry together. The README tables must match the list: `tests/shortcut-list.test.ts` fails otherwise and prints the tables to paste.

A new menu command needs a channel in `MenuChannels`, a row in [`menu-command-guard.ts`](../../src/shared/menu-command-guard.ts) and an item made with `command(channel)` in [`menu.ts`](../../src/main/menu.ts), which gives the item its id.

## Key modules & files

| Piece | File |
|---|---|
| Shortcut list, key texts and filter | [`src/shared/shortcuts.ts`](../../src/shared/shortcuts.ts) |
| Dialog | [`ShortcutsModal.tsx`](../../src/renderer/src/features/shortcuts/ShortcutsModal.tsx) |
| Which commands can run | [`src/shared/menu-command-guard.ts`](../../src/shared/menu-command-guard.ts) |
| Reporting what is open | [`useMenuStateReport.ts`](../../src/renderer/src/hooks/useMenuStateReport.ts), [`menu-state-reporter.ts`](../../src/renderer/src/logic/menu-state-reporter.ts) |
| Menu | [`src/main/menu.ts`](../../src/main/menu.ts) |

## Edge cases

- The menu follows the window about 50 ms later. The window still checks every command itself, so a click in between does nothing wrong.
- Until a page has loaded and reported, and after the window closes, the menu shows the state for no repository.
- On macOS the app menu (with About), Edit and Window are never disabled.
- In the merge editor's result, Ctrl+/ stays Monaco's comment key: the shortcuts dialog cannot open over another dialog anyway.
- Accelerators go by key position on some layouts; where Ctrl+/ does not work, use the Help menu.
