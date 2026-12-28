# Feature: Working tree & commits

## Purpose

Inspect and mutate the working tree: stage/unstage, discard, stash, commit (including amend), and set Git author identity used for new commits.

## User flow

1. Switch to **Changes** (or select the working-copy row).
2. Browse staged / unstaged / untracked lists; open a file for its staged or unstaged Monaco diff, inline or side by side ([Diff view](#diff-view)).
3. Stage paths ([which files an action affects](#file-list)), write a message, Commit (optional Amend).
   Messages save per repository while typing and restore after switching views, switching repositories or restarting. A successful commit clears its draft, including when a following push fails. Failed commits keep the draft. Push/amend checkboxes are not persisted.
   Ticking Amend over an empty message box fills in the whole message of HEAD; text typed before is kept. Unticking brings the own draft back and drops edits of the filled-in message. When HEAD moves while a filled-in message is shown, the new HEAD's message replaces it, edits included. A filled-in message is never saved as the draft; it is kept, with its edits, while switching views and repositories until the app closes ([`commit-form.ts`](../../src/renderer/src/logic/commit-form.ts)).
   The message box grows with a long message, up to half the room it shares with the file list, then scrolls. The splitter above the form sets its resting height (`AppPreferences.commitMessageHeight`, 72 px by default); the file list always keeps 120 px. Dragging the box smaller than its message keeps that size until the message is cleared.
4. Stash panel (collapsed by default): expand to view / apply / pop / drop entries; stashing, at once or with options, stays available in the header ([Stashes](#stashes)).
5. Identity modal: set `user.name` / `user.email` at local or global scope.

## Keyboard

All shortcuts: **Help → Keyboard Shortcuts** ([Keyboard shortcuts](keyboard-shortcuts.md)).

- The file list is one Tab stop. ↑ / ↓, PageUp / PageDown, Home and End move through the staged files and then the other changes (as far as their sections are expanded) and show each diff. Space checks or unchecks the active file for Stage, Unstage and Discard.
- Ctrl+Enter (Cmd+Enter on macOS) in the message box commits, whenever the Commit button would.
- Enter stages the active file, or unstages it in the staged list. Delete or Backspace discards its unstaged changes, after the usual confirmation. Both act on the active file only, whatever is checked, and the next file in the same list becomes active. Enter skips a conflicted file, because staging marks it as resolved: use its menu or **Stage**.
- Ctrl+F (⌘F) focuses the file filter while Changes shows files. ↓ or Enter goes on to the list, Escape clears the text, and a second Escape returns to the list.
- In a diff, Alt+↓ / Alt+↑ (Option on macOS) go to the next / previous change ([Diff view](#diff-view)).
- Tab leaves the read-only diff. F6 / Shift+F6 move between the sidebar, the changes and the rest of the window ([History graph](history-graph.md#keyboard)).

## Small windows

Under 1400 px wide the file list is shown narrower than its saved width when the diff would get less than 280 px; the saved width comes back with the room. Under 900 px wide or 560 px high the Stage, Unstage and Discard buttons are icons, with their names in the hints. Under 700 px high the file list keeps 110 px and the column scrolls as a whole, so the stashes, a running operation and the commit form stay reachable. **Side by side** stays side by side at any width.

## File list

Each row shows the file name first and its folder dimmed after it; a long folder is cut off, and the tooltip has the full path. A rename or copy also shows where it came from.

**Stage**, **Unstage** and **Discard** act on the checked files they apply to and show how many: `Stage (3)`. With nothing checked they act on the active row, which their tooltip names. Discard leaves conflicted files out. The hovered and the active row have buttons for the same actions, and so has the file menu (right-click, Shift+F10); those act on that one file. Submodules and nested repositories have a badge and fewer actions ([Submodules & Git LFS](submodules-and-lfs.md)). The menu also has [File history](file-history.md), [Blame](blame.md), **Open in editor**, **Copy path** and **Show in folder** (**Reveal in Finder** on macOS).

The filter above the list narrows both sections by path: words in any order, or `*` and `?` as wildcards for the path or the file name. While it is active, files it hides are never staged, unstaged or discarded by an action: **Stage all** becomes **Stage shown (3)**, the select-all boxes check only shown files, and the counts read `3 of 120`. Checked files that are hidden stay checked and are counted as hidden. Committing is not filtered: it always commits everything staged. The filter is cleared when the tree is clean or the view is left.

## Folder tree

The **List** / **Tree** switch above the files shows them as one list or in their folders. The choice applies to every list of changed files (Changes, the files of a commit, Compare and the files of a stash), is saved as `AppPreferences.fileListView` (`list` by default) and is also in [Preferences](preferences.md). A tree stays a tree in a narrow window and for a single file.

- Folders come before files, both sorted by name, as in Explorer, most Linux file managers and code editors, and as in the sidebar's branch folders. Folders with nothing in them but one other folder share a row (`src/renderer/src`). Each folder shows how many files are below it. A renamed file is in its new folder and names the old path.
- Click a folder, or press Enter on it, to open or close it. → opens a folder or goes into it, ← closes it or goes to its parent; the other keys move through the rows on show. While a folder is active, the diff stays on the file that was active before, which keeps a mark at its left edge.
- A folder's check box checks all files below it, and shows a mixed state when only some are; Space does the same. Its menu stages, unstages or discards the files below it that the action applies to, and says how many. With nothing checked, **Stage**, **Unstage** and **Discard** act on the active folder. Discard asks first and saves the usual [Recovery](recovery.md) backup. As with **Stage all**, staging a folder marks its conflicted files as resolved; the menu says how many. Delete on a folder does nothing.
- After a file or folder is staged or discarded, the next file on show becomes active.
- A filter shows the matching files with their folders, all open, and folder actions work on these files only. Without the filter, closed folders are closed again.
- Closed folders in Changes are remembered per repository until the app closes; in a commit, a comparison or a stash, until another one is shown.
- The indent takes at most 30% of the list, so a deep tree has smaller steps instead of names out of view.

The tree is built in [`file-tree.ts`](../../src/renderer/src/logic/file-tree.ts) and rendered like the list, only near the viewport. The filter keeps the order of the full tree, so typing does not sort again.

## Diff view

A file's diff shows its changes inline, in one file. **Side by side** in the bar above the diff shows the old and the new file next to each other instead, and **Inline** switches back; View → Toggle Side-by-Side Diff does the same. The choice applies to every diff, here and in the History inspector, and is saved as `AppPreferences.diffView` (`inline` by default). Side by side keeps both panes however narrow the diff is. A file with both staged and unstaged changes also has **Unstaged** / **Staged** in that bar.

The arrow buttons beside that switch, or **Alt+↓ / Alt+↑** in the diff, go to the next and previous change and go round at the ends. The first press takes the first change from the top of the view; after a click in the diff, the search starts at the cursor. In Changes the hunk toolbar follows. The buttons are off when there is no change to go to (an image, equal texts, a diff still loading). They work in every diff: here, in the History inspector, in Compare and in a file's history ([`diff-navigation.ts`](../../src/renderer/src/logic/diff-navigation.ts)).

Diffs show syntax colors for the file's language: any of the ~80 Monarch grammars Monaco ships (C#, Java, Kotlin, Go, TypeScript, C/C++, XML project files and more), chosen by file name and extension. The palette button next to **Inline** turns them off and on for every diff and the merge editor, without reloading the open diff; View → Toggle Syntax Colors does the same. The choice is saved as `AppPreferences.syntaxHighlighting` (on by default). Text over 1 MB is always shown plain: Monaco colors on the main thread, and diffs never get that long (their text is capped).

Two more buttons apply to every diff, in either layout: **Word wrap** continues long lines on the next row (`AppPreferences.diffWordWrap`), and **Ignore whitespace** hides changes to whitespace at the start and end of lines (`AppPreferences.diffIgnoreWhitespace`). Both are off by default. While whitespace is ignored, next / previous change goes to the changes shown only, and a line above the diff says so when a file has nothing else to show ([`diff-notes.ts`](../../src/renderer/src/logic/diff-notes.ts)).

## Partial staging and discard

The text diff exposes **Stage hunk** / **Unstage hunk** and actions for selected changed lines. Unstaged text also offers **Discard hunk** / **Discard lines**, with confirmation and a [Recovery](recovery.md) backup first. If the diff changed since it loaded, reload it before applying a selection. Binary files, Git LFS files, submodules, whole-file additions/deletions, very large diffs and unsupported encodings use whole-file actions. Supported image types have before/after previews.

Hunk and line actions are off while **Ignore whitespace** is on, and the line above the diff says so: they work on Git's hunks, which also hold the whitespace changes the diff hides.

## Stashes

- The archive button in the panel's header stashes everything at once, untracked files included. The **…** button beside it opens the options: a message, **Include untracked files** (on by default) and **Keep staged changes** (`--keep-index`, offered when there are both staged and unstaged changes). Kept changes are in the stash as well, so commit them before applying it. When Git finds nothing to save, the app says so instead of reporting success.
- **View** lists the files of a stash with their status letters and shows the selected file's diff. Tracked files are compared with the commit the stash was made on; staged and unstaged changes to a file show as one. Untracked files, which Git keeps in the stash's third parent, come last.

## Live status

When preference `liveStatusWatch` is enabled (default; **Watch files for changes** in [Preferences](preferences.md)), the main process recursively watches the active repository with Node `fs.watch({ recursive: true })`. Debounced work-tree edits (and index changes) refresh status only; changes to HEAD, refs or merge/rebase state also refresh branches and tip-refresh history. The renderer coalesces overlapping watch events (one in-flight refresh, trailing rerun, status promoted to meta) and loads them through a single `repo:refresh` snapshot RPC. Tip history refresh runs only when the snapshot's history fingerprint (HEAD, refs, in-progress ops) changes, after a watch event and after the app's own Git actions alike (staging never reloads history). A refresh that found the same branches or status keeps the previous values, so nothing that shows them renders again; the open diff still reloads, since editing an already changed file changes only its diff. While the window is minimized or hidden, changes are only noted, and one refresh runs when it shows again. Linked worktrees and submodules keep that metadata outside the work tree (their `.git` is a file), so it is watched where Git keeps it: a linked worktree's own folder under the main repository's `.git/worktrees/` plus the shared `refs/` and `packed-refs`, or a submodule's repository under the superproject's `.git/modules/`. Another worktree's metadata refreshes this one only when its HEAD changes (a checkout there moves the [worktree marks](worktrees.md#branches-in-other-worktrees) on branches), and a submodule's commits refresh the superproject's status. Git's ignore rules decide which work-tree changes matter (`git check-ignore`, so tracked `build/` or `dist/` files still count); `.git/objects` and lock files are skipped outright. Dependency and cache folders such as `node_modules` and temp files such as `*.bak` are skipped too, unless the repository tracks files with such names: one `git ls-files` finds those, and is repeated only after the index changed ([`watch-noise.ts`](../../src/shared/watch-noise.ts)). Background reads never take the index lock (`GIT_OPTIONAL_LOCKS=0`).

When the operating system refuses to watch more files — Linux's inotify limit (`fs.inotify.max_user_watches`), or too many open files — the repository is polled instead. Every 5 seconds while one of the app's windows is focused, the app compares a fingerprint of `git status --porcelain=v2 --branch --untracked-files=all` and the refs, and refreshes branches, status and history when it changes. The same happens when a watch fails for another reason (a network drive disconnects) and cannot be opened again at once; watching is then tried again every minute. If polling fails too, because the folder is gone or Git cannot read the repository, the banner says that what is shown may be out of date, and updates resume when the repository is back. A banner above the list says so (on Linux, with the command that raises the limit) and can be dismissed.

| Piece | File |
|---|---|
| Watcher | [`src/main/repo-watcher.ts`](../../src/main/repo-watcher.ts) |
| Polling fingerprint | [`src/git-worker/ops/watch.ts`](../../src/git-worker/ops/watch.ts) |
| Snapshot refresh | [`src/git-worker/ops/session-snapshot.ts`](../../src/git-worker/ops/session-snapshot.ts), `repo:refresh` |
| Refresh coalescing | [`src/renderer/src/logic/repo-refresh-scheduler.ts`](../../src/renderer/src/logic/repo-refresh-scheduler.ts) |
| IPC | `repo:watch` / `repo:unwatch` / `repo:on-changed` / `repo:on-watch-state` / `repo:refresh` |
| UI subscription | [`src/renderer/src/hooks/useRepoSession.ts`](../../src/renderer/src/hooks/useRepoSession.ts) |
| Polling notice | [`src/renderer/src/shell/WatchNotice.tsx`](../../src/renderer/src/shell/WatchNotice.tsx) |

## Key modules & files

| Piece | File |
|---|---|
| Changes pane | [`src/renderer/src/features/changes/WorkingTreeDetailPane.tsx`](../../src/renderer/src/features/changes/WorkingTreeDetailPane.tsx) |
| File list, filter box | [`src/renderer/src/features/changes/ChangesFileList.tsx`](../../src/renderer/src/features/changes/ChangesFileList.tsx), [`src/renderer/src/features/changes/ChangesFilterBox.tsx`](../../src/renderer/src/features/changes/ChangesFilterBox.tsx) |
| Folder tree: building and moving in it, its state in Changes, folder row, switch | [`src/renderer/src/logic/file-tree.ts`](../../src/renderer/src/logic/file-tree.ts), [`src/renderer/src/features/changes/useChangesTree.ts`](../../src/renderer/src/features/changes/useChangesTree.ts), [`src/renderer/src/components/FileTreeRow.tsx`](../../src/renderer/src/components/FileTreeRow.tsx), [`src/renderer/src/components/FileListViewSwitch.tsx`](../../src/renderer/src/components/FileListViewSwitch.tsx) |
| Files of a commit, comparison or stash | [`src/renderer/src/components/ChangedFilesList.tsx`](../../src/renderer/src/components/ChangedFilesList.tsx) |
| Which files an action affects, filter matching, name and folder | [`src/renderer/src/logic/changes-scope.ts`](../../src/renderer/src/logic/changes-scope.ts), [`src/renderer/src/logic/path-filter.ts`](../../src/renderer/src/logic/path-filter.ts), [`src/renderer/src/logic/path-label.ts`](../../src/renderer/src/logic/path-label.ts) |
| Diff viewer, Inline / Side by side switch and syntax colors | [`src/renderer/src/features/diff/FileDiffViewer.tsx`](../../src/renderer/src/features/diff/FileDiffViewer.tsx), [`src/renderer/src/features/diff/DiffViewSwitch.tsx`](../../src/renderer/src/features/diff/DiffViewSwitch.tsx), [`src/renderer/src/features/diff/SyntaxHighlightToggle.tsx`](../../src/renderer/src/features/diff/SyntaxHighlightToggle.tsx), [`src/renderer/src/logic/syntax-language.ts`](../../src/renderer/src/logic/syntax-language.ts) |
| Status letters | [`src/renderer/src/components/ui/FileStatusDot.tsx`](../../src/renderer/src/components/ui/FileStatusDot.tsx), [`src/renderer/src/logic/file-status.ts`](../../src/renderer/src/logic/file-status.ts) |
| Working-tree hook | [`src/renderer/src/hooks/useWorkingTree.ts`](../../src/renderer/src/hooks/useWorkingTree.ts) |
| Identity modal | [`src/renderer/src/features/identity/IdentityModal.tsx`](../../src/renderer/src/features/identity/IdentityModal.tsx) |
| Status / stage / commit | [`src/git-worker/ops/status.ts`](../../src/git-worker/ops/status.ts) |
| Stash | [`src/git-worker/ops/stash.ts`](../../src/git-worker/ops/stash.ts), [`StashModal.tsx`](../../src/renderer/src/features/changes/StashModal.tsx) (options), [`StashFilesModal.tsx`](../../src/renderer/src/features/changes/StashFilesModal.tsx) (files) |
| Identity | [`src/git-worker/ops/identity.ts`](../../src/git-worker/ops/identity.ts) |
| IPC surface | [`src/shared/ipc/channels.ts`](../../src/shared/ipc/channels.ts) (`git:*`, `history:working-tree-diff`) |

## Data touched

- Index and working tree via Git
- Stash reflog
- Local/global Git config for identity
- Reads `StatusEntry`, `DiffResult`, `StashEntry`, `GitIdentity`
- Filesystem notifications for the active repo (when live watch is on)

## Edge cases & rules

- New files are listed one by one, also inside new folders (`git status --untracked-files=all`). With more than 5,000 new files — usually a dependency or build folder that is not ignored — each new folder is listed as one `folder/` entry instead (`--untracked-files=normal`). The worker remembers that for a minute, so refreshes in that time go straight to the folder listing instead of walking every new file first.
- The file list renders only the rows near the viewport ([`useListWindow`](../../src/renderer/src/hooks/useListWindow.tsx)), so thousands of changed files scroll, check and navigate as fast as a few. Rows have one fixed height, measured from the first one. Typing the commit message renders only the commit form ([`CommitForm`](../../src/renderer/src/features/changes/CommitForm.tsx)).
- Each file has a status letter for its section, coloured as in the [Brandbook](../brandbook.md#file-status): Staged shows the index change and Changes the work-tree change, so a file added and then edited again is a green `A` under Staged and an amber `M` under Changes. Hover a letter for the status; a rename or copy also names the path it came from.
- A file moved outside Git is listed as a deleted file plus a new one until both are staged; only then does Git report a rename.
- Discard restores tracked files from the index and moves untracked files and folders to the Trash; conflicted paths are refused. Discarding and dropping a stash ask first, in an in-app dialog.
  When a folder took the place of a tracked file, or a file the place of its folder, Git would delete it to bring the file back. It goes to the Trash first, ignored files included, and the confirmation names it (`planDiscard` in [`status.ts`](../../src/git-worker/ops/status.ts)).
  Tracked discard, including hunks or lines, first saves an index/work-tree snapshot in [Recovery](recovery.md). If a snapshot cannot be saved, discard stops. A dropped stash is kept in Recovery the same way.
  View, apply, pop and drop check that the entry is still the stash that was listed. If another tool changed the stash list, nothing is touched and the list is reloaded.
  Before the first commit, unstage new files to discard them to the Trash.
- Staging, unstaging and discarding many paths is split into batches that fit on one command line.
- While a fetch runs, staging, unstaging, discarding, stashing, committing and amending work as usual. Continuing or aborting a merge or rebase waits for it, and so does everything during a pull or push ([Scheduler lanes](../architecture.md#scheduler-lanes)). The refresh after the fetch keeps the message, the checks and the selected file.
- Commit + push during a fetch commits at once and pushes when the fetch is over; the toolbar shows the fetch until then.
- Commit + push: when the push fails, the commit is kept, the form is cleared, and the error says the push failed.
- Conflicted paths surface in status and typically open the merge editor from the shell.
- Empty repo (no HEAD) forces Changes view after history load.
- Identity email must be a valid email when setting via `SetGitIdentityRequestSchema`.
- Commit with an empty index shows guidance to Stage / Stage all (not raw `git commit` stderr); amend without staged changes is still allowed for message-only amends.
- Live watch is paused when `liveStatusWatch` is false or no repo is active.

## Diagram

```mermaid
sequenceDiagram
  actor User
  participant FS as FSWatcher
  participant Main as Main IPC
  participant UI as App
  participant Git as git-worker
  User->>FS: edit file outside app
  FS->>Main: debounced repo:on-changed
  Main->>UI: worktree or git-meta
  UI->>Git: status / branches
  Git-->>UI: StatusEntry[]
```
