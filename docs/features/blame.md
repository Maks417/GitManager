# Feature: Blame

## Purpose

Show which commit last changed each line of a file, and step back to the versions before it.

## User flow

1. Open a file's menu (right-click, or Shift+F10) in Changes or in the inspector's file list:
   - **Blame** shows the file as it is in the work tree. It is off for untracked files.
   - **Blame at this commit** (inspector only) shows the file as it was in the selected commit. It is off when that commit deleted the file.

   [File history](file-history.md) offers **Blame at this commit** as well.
2. The gutter names the commit, author and date at the start of each block of lines. Neighbouring blocks have alternating backgrounds. Lines that are not committed say "Not committed yet".
3. Put the cursor on a line: the bar above the text names its commit.
   - **Show in History** closes the dialog and jumps to that commit.
   - **Blame before this change** shows the file as it was just before that commit, under its old name if it was renamed. **← Back** returns.
4. **File history** opens the list of commits that changed the file.

## Key modules & files

| Piece | File |
|---|---|
| Dialog | [`BlameModal.tsx`](../../src/renderer/src/features/blame/BlameModal.tsx) |
| File menu | [`FileMenuProvider.tsx`](../../src/renderer/src/state/FileMenuProvider.tsx) |
| Blame and parsing | [`file-history.ts`](../../src/git-worker/ops/file-history.ts) (`getBlame`) |
| IPC | `history:blame` |

## Data touched

Reads the file in the work tree or in a commit (`BlameResult`). It changes nothing.

## Edge cases & rules

- Files over 180,000 characters, binary files and Git LFS files cannot be blamed; the dialog says so. Submodules have no Blame.
- A file that is gone from the work tree gives an error under **Blame**; **Blame at this commit** still works where the commit has the file.
- **Blame before this change** is off when there is no earlier version, as for lines from the commit that added the file.
- Blame runs with `--no-textconv`, so a conversion program set by the repository never runs.

## Diagram

```mermaid
sequenceDiagram
  actor User
  participant UI as BlameModal
  participant Main as Main IPC
  participant Git as git-worker
  User->>UI: Blame
  UI->>Main: history.blame (path, commit or work tree)
  Main->>Git: git blame --porcelain
  Git-->>UI: BlameResult
  User->>UI: Blame before this change
  UI->>Main: history.blame (previous path and commit)
  Main->>Git: git blame --porcelain
  Git-->>UI: BlameResult
```
