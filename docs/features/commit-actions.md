# Feature: Commit actions

## Purpose

Work with one commit picked in History: check it out, compare it, branch or tag at it, merge, rebase, cherry-pick, revert, or reset the current branch to it.

## User flow

1. Right-click a commit in History, press Shift+F10 on it, or use **More** in the inspector. The inspector also has buttons for **Copy SHA**, **Merge into current** and **Rebase onto**.
2. Pick an action. Menu labels name the current branch, or `HEAD` when it is detached.

| Action | What it does |
|---|---|
| **Check out this commit** | Asks first, then detaches HEAD there. Uncommitted changes are carried over when Git can do so safely |
| **Compare with HEAD** | Opens [Reference comparison](reference-comparison.md) with this commit as base and HEAD as target, as exact snapshots |
| **New branch here** | Creates a branch at the commit, checked out or not |
| **New tag here** | Asks for a name and an optional message. A message makes an annotated tag; without one it is lightweight |
| **New worktree here…** | Opens the [New worktree](worktrees.md) dialog for this commit |
| **Merge into …** / **Rebase … onto this** | Merges the commit into the current branch, or rebases that branch onto it, after asking |
| **Cherry-pick onto …** | Applies the commit on top of the current branch as a new commit, after asking |
| **Revert** | Adds a commit that undoes this one, after asking |
| **Edit commits from here…** | Reorders, combines, rewords and drops the commits from this one up to the newest ([Interactive rebase](interactive-rebase.md)) |
| **Reset … to here** | Opens the [reset dialog](#reset) |
| **Push tag**, **Delete tag**, **Delete tag … on remote** | One set for each tag on the commit. Tags can also be browsed in the [sidebar](branches-and-sync.md#tags). The two remote actions show only when the repository has a remote |
| **Copy SHA**, **Copy message** | The full id, or the subject and body |

### Cherry-pick and revert

Git's prepared commit message is used as it is. When conflicts stop the operation, the [merge editor](merge-editor.md) opens. After resolving them, use **Continue cherry-pick** (or **revert**), **Skip commit** or **Abort**, in the merge editor or in Changes. When the commit turns out to change nothing, Git stops too: its message is shown, and Changes has the same buttons.

### Reset

| Mode | Commits after the picked one | Uncommitted changes |
|---|---|---|
| **Soft** | Leave the branch; their changes stay, staged | Kept |
| **Mixed** (selected at first) | Leave the branch; their changes stay in the files, unstaged | Kept, unstaged |
| **Hard** | Leave the branch, and their changes leave the files | Tracked changes are discarded |

The dialog says how many commits leave the branch, and for a hard reset how many files with uncommitted changes there are.

## Key modules & files

| Piece | File |
|---|---|
| Menu | [`CommitMenuProvider.tsx`](../../src/renderer/src/state/CommitMenuProvider.tsx), tag items shared with the sidebar in [`useTagMenuItems.ts`](../../src/renderer/src/state/useTagMenuItems.ts) |
| Inspector buttons | [`CommitDetailPane.tsx`](../../src/renderer/src/features/commit-detail/CommitDetailPane.tsx) |
| Reset and tag dialogs | [`ResetModal.tsx`](../../src/renderer/src/features/commit-actions/ResetModal.tsx), [`TagModal.tsx`](../../src/renderer/src/features/commit-actions/TagModal.tsx) |
| Continue / Skip / Abort bar | [`OperationBar.tsx`](../../src/renderer/src/components/OperationBar.tsx) |
| Cherry-pick, revert, reset, local tags | [`commits.ts`](../../src/git-worker/ops/commits.ts) |
| Checkout, merge, rebase, tags on the remote | [`branches.ts`](../../src/git-worker/ops/branches.ts) |

## Data touched

- HEAD, the current branch, the index and the work tree
- Tags, here and on the remote
- `CHERRY_PICK_HEAD` / `REVERT_HEAD`, which say that a cherry-pick or revert is in progress
- [Recovery](recovery.md) backups, before a reset, a rebase, editing commits or deleting a tag

## Edge cases & rules

- In the menu, merge, rebase, cherry-pick, revert and reset are off while another merge, rebase, cherry-pick or revert is in progress. All but Revert are also off on the HEAD commit, as is checkout.
- **Edit commits from here…** is off for the same reasons, with a detached HEAD, for a commit that is not on the current branch, and when a merge commit is in between. Its tooltip says which.
- A merge commit is cherry-picked or reverted against its first parent (`-m 1`): the changes it brought into the branch it was merged into.
- Every reset first saves the previous HEAD in Recovery; a hard reset also saves tracked changes. If that fails, nothing is reset. Untracked files are not in the backup.
- A tag name must be valid for Git (`git check-ref-format`), and an existing tag is never moved.
- Tags go to `origin`, or to the only remote. With several remotes and no `origin`, the push is refused.
- Pushing a tag, or deleting it on the remote, shows progress and **Cancel** in the toolbar, like any push. Deleting a tag here leaves its copy on the remote, and the other way round. The commit of a tag deleted here is saved in Recovery, as the tag may be all that keeps it; the message of an annotated tag is not.

## Diagram

```mermaid
sequenceDiagram
  actor User
  participant UI as CommitMenuProvider
  participant Main as Main IPC
  participant Git as git-worker
  User->>UI: Cherry-pick / Revert, confirm
  UI->>Main: git.cherryPick / git.revert
  Main->>Git: cherryPickCommit / revertCommit
  alt conflicts
    Git-->>UI: conflicts[]
    UI->>UI: open MergeEditorModal
    User->>UI: resolve, then Continue / Skip / Abort
    UI->>Main: git.sequencerStep
    Main->>Git: --continue / --skip / --abort
  else clean
    Git-->>UI: no conflicts
  end
  UI->>UI: afterGitMutation
```
