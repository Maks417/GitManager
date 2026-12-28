# Feature: Preferences, editor and terminal

## Purpose

One dialog for the choices the app remembers, and commands that open a file or a repository in the user's own editor or terminal.

## User flow

1. **File → Preferences…** (Ctrl+,), or **Git Manager → Settings…** (⌘,) on macOS, opens the dialog. It works without a repository.
2. Every change is saved and applied at once; there is no Save button. The toolbar's theme switch, the List / Tree switch above the files, the diff switches and the View menu change the same preferences, so both always show the same value.
3. Under **Tools**, choose an external editor and terminal from the programs found on the computer, or **Browse…** for any other.
4. Open things from:
   - a file's context menu in Changes and in the commit inspector: **Open in editor**
   - **Repository → Open Repository in Editor** and **Open in Terminal**
   - the context menu of a repository in the sidebar (right-click, Shift+F10 or the menu key): **Open**, **Open in editor**, **Open in terminal**, **Open folder** (**Open in Finder** on macOS), **Copy path**, **Remove from list…**

| Section | Preference | `AppPreferences` key |
|---|---|---|
| Appearance | Theme, inspector position, lists of changed files as a list or a tree ([Folder tree](working-tree.md#folder-tree)) | `theme`, `detailDock`, `fileListView` |
| Diffs | Default view, syntax colors, wrap long lines, ignore whitespace at the start and end of lines | `diffView`, `syntaxHighlighting`, `diffWordWrap`, `diffIgnoreWhitespace` |
| Repositories | Watch files for changes ([live status](working-tree.md#live-status)) | `liveStatusWatch` |
| Repositories | Fetch in the background, and how often ([background fetch](branches-and-sync.md#background-fetch)) | `backgroundFetch`, `backgroundFetchMinutes` |
| Updates | Check for updates automatically (at start and every few hours) | `checkUpdatesOnStart` |
| Tools | External editor, external terminal | `externalEditor`, `externalTerminal` |

## Key modules & files

| Piece | File |
|---|---|
| Dialog | [`PreferencesModal.tsx`](../../src/renderer/src/features/preferences/PreferencesModal.tsx) |
| Its rows, as a list | [`preference-rows.ts`](../../src/renderer/src/logic/preference-rows.ts) |
| Actions in the window | [`useExternalTools.ts`](../../src/renderer/src/hooks/useExternalTools.ts) |
| Known programs, their arguments and environment (pure) | [`external-tools.ts`](../../src/main/external-tools.ts) |
| Checks and starting programs | [`open-external.ts`](../../src/main/open-external.ts) |
| IPC | `prefs:get`, `prefs:set`, `shell:open-in-editor`, `shell:open-in-terminal`, `shell:list-tools`, `shell:pick-program` |

## Edge cases & rules

- Turning on **Watch files for changes** watches the open repository again and refreshes it, to catch up. Turning it off stops watching at once. **Check for updates automatically** starts or stops the periodic check at once.
- **Fetch in the background** is off by default, also in profiles from older versions. Turning it off stops a running background fetch.
- Without a chosen terminal, the first one found is used: Windows Terminal, then PowerShell; Terminal on macOS; `x-terminal-emulator`, then known terminals, on Linux.
- Without a chosen editor, a file opens with the system's default program. Files the system might run instead of show (programs, scripts on Windows, anything with the execute permission on macOS and Linux) are refused with a hint to choose an editor. So are folders and whole repositories, which have no default editor.
- The preference is the full path of a program, without arguments. On Windows it must be an `.exe`: `.cmd` and `.bat` launchers (such as `code.cmd`) run through the command prompt, which would read parts of a path as commands. A program that was moved or removed gives an error with its name and path.
- Programs start without a shell, detached, with each path as one argument. Terminals start in the repository's folder, editors in the home folder. On Windows, console programs get their window from `conhost.exe`.
- The child's environment leaves out the variables that point Git at a repository, and those of Electron, the app and an AppImage.
- The program comes only from the user's preferences, never from a repository. The main process accepts a new one only when it found the program itself or the user picked it in the system dialog.
- The repository must be on the saved list, and a file must exist and lie inside the work tree, links followed, outside `.git`. A commit can list a file that is gone by now: the error says so.
