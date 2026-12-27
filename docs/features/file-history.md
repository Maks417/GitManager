# Feature: File history

## Purpose

List every commit that changed one file, across renames, with the file's diff in each.

## User flow

1. In Changes or in the inspector's file list, open a file's menu (right-click, or Shift+F10) and choose **File history**. It is off for untracked files.
2. The list shows the newest 100 commits: status letter, subject, id, author and date, and the old path where the file was renamed or copied. **Load older commits** adds the next 100.
3. Select a commit, by click or with the arrow keys, to see the file's diff in it. The diff has the usual controls ([Diff view](working-tree.md#diff-view)).
4. **Show in History** closes the dialog and jumps to the commit. **Blame at this commit** opens [Blame](blame.md) for the file as it was then; it is off for a commit that deleted the file.

## Key modules & files

| Piece | File |
|---|---|
| Dialog | [`FileHistoryModal.tsx`](../../src/renderer/src/features/file-history/FileHistoryModal.tsx) |
| File menu | [`FileMenuProvider.tsx`](../../src/renderer/src/state/FileMenuProvider.tsx) |
| Log and parsing | [`file-history.ts`](../../src/git-worker/ops/file-history.ts) (`getFileHistory`) |
| IPC | `history:file-history`, `history:file-diff` |

## Data touched

Reads commits and Git blobs (`FileHistoryPage`, `DiffResult`). It changes nothing.

## Edge cases & rules

- The history starts at HEAD, also when the dialog is opened from a commit on another branch.
- Renames are found by Git (`git log --follow`), so a file that changed a lot while it was renamed may look new there.
- For a merge commit, the diff is against its first parent.
- A file without commits, or a repository without any, shows "No commits changed this file."
- For a Git LFS file, the commits that changed its pointer are listed. Submodules have no file history ([Submodules & Git LFS](submodules-and-lfs.md)).
- **Show in History** looks through at most 10,000 commits, like any jump ([History graph](history-graph.md)).

## Diagram

```mermaid
sequenceDiagram
  actor User
  participant UI as FileHistoryModal
  participant Main as Main IPC
  participant Git as git-worker
  User->>UI: File history
  UI->>Main: history.fileHistory
  Main->>Git: git log --follow
  Git-->>UI: FileHistoryPage
  User->>UI: select a commit
  UI->>Main: history.fileDiff
  Main->>Git: getFileDiff
  Git-->>UI: DiffResult
```
