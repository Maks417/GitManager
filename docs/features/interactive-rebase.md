# Feature: Interactive rebase

## Purpose

Tidy the newest commits of the current branch before sharing them: reorder, squash, fix up, reword or drop.

## User flow

1. In History, open the menu of the oldest commit to change and pick **Edit commits from here…**.
2. The dialog lists the commits from that one up to the newest, **oldest first**. Git applies them from top to bottom, so Squash and Fixup combine a commit with the one **above** it.
3. Pick an action for each commit, and move commits by dragging, with <kbd>Alt</kbd>+<kbd>↑</kbd> / <kbd>Alt</kbd>+<kbd>↓</kbd>, or from the row's menu (right-click, Shift+F10).
4. A line below the list says what will happen. **Start rebase** saves a backup and runs it. Then the new HEAD is selected.

| Action | Key | Result |
|---|---|---|
| **Keep** | K | The commit stays as it is |
| **Reword** | R | It gets a new message |
| **Squash** | S | It becomes part of the commit above; you edit the message, prefilled with those of the commits |
| **Fixup** | F | It becomes part of the commit above, which keeps its message |
| **Drop** | D | It is left out |

↑ and ↓ move between the rows. Enter goes to the message box of the row, or to its action. Commits that become one have one message box, under the last of them.

### When Git stops part way

A conflict opens the [merge editor](merge-editor.md). **Continue rebase**, **Skip commit** and **Abort rebase** are there and in Changes, as for any rebase. Continuing uses the messages entered in the dialog, also after a restart of the app. Aborting puts the branch and its files back.

When a hook refuses a commit, Changes opens and the hook's message is shown. Continue asks the hook again.

## What is refused

- In the menu, with the reason as tooltip: a commit that is not on the current branch, a detached HEAD, another operation in progress, a **merge commit** in the range (merges are not rebuilt; edit the commits after the last one), and more than 200 commits. When the loaded history does not show it, the dialog says so instead.
- In the dialog: Squash or Fixup without a commit above it that stays, dropping every commit, and an empty message.
- Uncommitted changes of tracked files, as for any rebase. With `rebase.autoStash` on, Git puts them aside and back.
- A branch that changed after the dialog was opened.

## How it works

```mermaid
sequenceDiagram
  actor User
  participant UI as EditCommitsModal
  participant Worker as git-worker
  participant Git
  User->>UI: Edit commits from here…
  UI->>Worker: getEditableCommits
  Worker-->>UI: commits, oldest first
  User->>UI: actions, order, messages, Start
  UI->>Worker: editCommits (HEAD seen, steps)
  Worker->>Worker: read the range again, compare, save the backup
  Worker->>Git: hash-object: todo list and messages
  Worker->>Git: rebase --interactive
  Git->>Git: sequence editor writes the todo list
  loop reworded or squashed commit
    Git->>Git: editor writes the message
  end
  alt conflict or refused by a hook
    Git-->>UI: rebase in progress
    User->>UI: Continue / Skip / Abort
  else done
    Git-->>UI: new HEAD
  end
```

- **No editor.** `GIT_SEQUENCE_EDITOR` and `GIT_EDITOR` are two fixed shell functions. The app cannot be its own editor, as the packaged app does not run as Node ([fuses](../releases.md#electron-fuses)); Git brings a shell on every system.
- **No text in commands.** The todo list and the messages are written as Git objects. The functions get only object ids and copy the objects into Git's files, so quotes, backslashes and other alphabets in messages or folder names need no escaping, and there is no temporary folder.
- **Which message.** `rebase-merge/git-manager-messages` maps commits to messages, and the last line of Git's `rebase-merge/done` names the commit Git is at. The file is in Git's own folder for the rebase, so it lasts until the rebase is finished or aborted, and it marks a rebase the app has messages for.
- **The user's settings.** Those that would change the list or the messages are set for these commands only: `core.commentChar`, `commit.cleanup`, `commit.verbose`, `i18n.commitEncoding`, `rebase.autoSquash`, `rebase.missingCommitsCheck`, `rebase.abbreviateCommands`, `rebase.instructionFormat`, `rebase.updateRefs` and `rebase.rebaseMerges`. Hooks and signing work as usual.

## Key modules & files

| Piece | File |
|---|---|
| Dialog | [`EditCommitsModal.tsx`](../../src/renderer/src/features/commit-actions/EditCommitsModal.tsx) |
| Rows, message boxes, summary, reasons in the menu | [`logic/edit-commits.ts`](../../src/renderer/src/logic/edit-commits.ts) |
| Validation, proposed message, todo list | [`shared/edit-commits.ts`](../../src/shared/edit-commits.ts) |
| Reading and checking the range, backup | [`ops/edit-commits.ts`](../../src/git-worker/ops/edit-commits.ts) |
| Running, continuing and skipping without an editor | [`ops/rebase-plan.ts`](../../src/git-worker/ops/rebase-plan.ts) |

## Data touched

- The current branch, the index and the work tree
- A [Recovery](recovery.md) backup of the old tip
- Loose Git objects for the todo list and messages, which Git's garbage collection removes later

## Edge cases & rules

- A commit that ends up without changes is **kept** as an empty commit; the rebase does not stop for it. Git before 2.26 cannot do that for a commit whose change is already there, and leaves it out.
- Messages are stored as typed, `#` lines included. Only line breaks at the start and white space at the end go.
- Commits on a remote-tracking branch are marked **pushed**, and the dialog warns that a force push will be needed.
- Other branches on the edited commits stay where they are.
- Skipping a squashed commit on a conflict keeps the message of a reworded commit above it.
- Continuing in a terminal uses your own editor, without the messages from the dialog. In a stopped squash, Git's comment lines then start with an invisible character and have to be deleted by hand.
