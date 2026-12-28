# Feature: Recovery

## Purpose

Recover previous commits, tracked edits and dropped stashes after Git operations performed in the app. Saved backups keep their Git objects reachable for 90 days, up to the newest 300 backups, or until removed earlier.

## User flow

1. Open **Recovery** above History or **Repository → Recovery**.
2. For a **Saved commit** or **HEAD history** entry, use **Create branch** to keep that commit. Checkout is off by default. **Show commit** opens it in History, including commits no current branch reaches.
3. For a **Tracked-file backup** or a **Dropped stash**, commit or stash all current changes, including untracked files, then use **Restore changes**. Confirm to apply the saved index and working-tree changes to the current branch. A dropped stash also brings back its untracked files.
4. The backup remains after restoration. **Remove** explicitly deletes a saved backup after confirmation. **Refresh** reloads history and backups. **Show more backups** loads the next 50.

## Automatic backups

| Operation in the app | Backup |
|---|---|
| Amend | Previous HEAD commit |
| Reset (soft, mixed or hard) | Previous HEAD commit |
| Hard reset | Tracked index and working-tree changes, when present |
| Rebase, editing commits | Previous HEAD commit |
| Delete branch | That branch's tip commit |
| Delete tag (here, not on a remote) | The commit it leads to, without the tag's message |
| Discard tracked files, hunks or lines | Index and working-tree changes of those files, when present |
| Drop stash | The stash itself, untracked files included, labelled with its message and date |

A backup made before a discard holds only the files being discarded, with both their staged and unstaged changes (for hunks or lines, the whole file they are in). Other changed files are neither read nor kept. A hard reset saves every tracked change in the repository. Untracked files discarded from Changes go to the OS Trash. They are not part of tracked-file snapshots. The same goes for an untracked folder or file that took the place of a discarded tracked file.

## How long backups are kept

A backup is deleted once it is older than **90 days** or no longer among the newest **300** ([`recovery-limits.ts`](../../src/shared/recovery-limits.ts)). The check runs when a backup is saved: on the first one in a repository after the app starts, then on every 20th, so there can be a few more than 300 in between. Age and order come from the time in the ref's name. Backups made by earlier versions count too. When the check fails, the backup just made stays and the operation goes on.

## Key modules & files

| Piece | File |
|---|---|
| Dialog | [RecoveryModal.tsx](../../src/renderer/src/features/recovery/RecoveryModal.tsx) |
| Backups, reflog and restoration | [recovery.ts](../../src/git-worker/ops/recovery.ts) |
| Operation hooks | [status.ts](../../src/git-worker/ops/status.ts), [commits.ts](../../src/git-worker/ops/commits.ts), [branches.ts](../../src/git-worker/ops/branches.ts), [stash.ts](../../src/git-worker/ops/stash.ts), [patch.ts](../../src/git-worker/ops/patch.ts) |

## Data touched

- Saved refs under `refs/git-manager/recovery/`, with a reflog label for the operation.
- Git objects in the shape of a stash (a commit of the work tree whose parents are HEAD and a commit of the index), without changing the user's stash list, index or working tree. A dropped stash is kept as it was. The others are made in one of three ways:
  - For a discard, in a private index in the system's temp folder: HEAD's files, then the staged versions of the discarded paths (the index commit), then their work-tree versions (the work-tree commit). A staged rename also records that the old name is gone. The result has the same trees as `git stash create` when only those paths changed. Two cases differ: a file added with `git add -N` is saved, where `git stash create` refuses, and a file replaced by a folder is saved as deleted, where `git stash create` keeps the old file.
  - For a hard reset, by `git stash create`.
  - For the whole tree with unresolved conflicts, a private temporary index and `commit-tree` save the file content and ordinary staged entries instead. The real index and conflicted files stay untouched.
- Saved backups in pages of 50 and 100 recent entries in the current worktree's HEAD reflog. The labels of a page come from one `git log -g` over its refs; a ref whose reflog has expired is listed as "Saved backup".

## Edge cases & rules

- Saved refs are excluded from normal all-branches History and branch decorations, and from the fingerprints that decide whether History reloads; inspect them by commit id through Recovery. Backups are local and normal branch pushes do not publish them.
- Saved refs/objects are shared by linked worktrees. Removing a linked worktree keeps them in the common Git directory. Removing the main repository folder moves that directory and its backups to the Trash too.
- Restoration requires a clean working tree/index and no merge, rebase, cherry-pick or revert in progress. A different branch may cause apply conflicts; normal conflict handling is then available. The snapshot is kept even when apply fails.
- When the staged part of a dropped stash no longer fits the branch, the stash is applied without it: those changes come back unstaged, as with Apply in the stash list.
- Popping a stash saves no backup: Git removes the entry only once its changes are in the working tree.
- Before a hard reset, snapshots made during conflicts preserve the conflicted files' current content, including markers, but not their unresolved index stages or the in-progress operation itself. Those entries are labelled accordingly.
- Tracked snapshots require an existing commit. Before the first commit, tracked discard is refused with guidance to commit first or unstage a new file and discard it to the Trash.
- A failed backup blocks the destructive step. A failed operation may leave a useful backup from before the attempt.
- HEAD reflog entries can expire according to Git configuration. Removing a backup, or its expiry, allows Git garbage collection to reclaim objects no other ref reaches.
- This provides branch recovery and tracked-change restoration, not a general redo stack. Untracked files outside a stash, edits inside submodules, and operations outside the app are not automatically snapshotted.
