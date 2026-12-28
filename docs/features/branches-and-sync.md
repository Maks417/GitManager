# Feature: Branches & sync

## Purpose

Operate on branches, tags and remotes: checkout (local and remote-tracking), create/rename/delete, fetch/pull/push, opening the host's page for a new pull request, merge, and rebase (including continue/abort while rebasing).

## User flow

1. Sidebar shows the current branch and expandable local / remote branch lists with ahead/behind. The local list is open by default. Every branch can show only its own history or jump to its tip in the history ([History graph](history-graph.md)). The repository list and each branch list are one Tab stop: ↑ / ↓, Home and End move between rows, and Enter opens the repository or checks out the branch.
   The filter box above the lists narrows branches, remote branches and [tags](#tags) as you type. Words match in any order, case-insensitively, and the matched parts are highlighted. `*` and `?` make a glob instead (`feature/*`); a remote branch also matches it without its remote name. Each list renders at most 500 results and counts the rest; while a filter is set, the three sections stay open and their headers show `matches/total`. Escape clears the text, a second Escape leaves the box, and ↓ moves to the first result. View → Find Branch (Ctrl/Cmd+Shift+B) focuses it, expanding the sidebar first ([`BranchFilterBox`](../../src/renderer/src/shell/BranchFilterBox.tsx)).
   Without a filter, branches are grouped into folders at each `/`, and remote branches under one folder per remote ([`branch-tree.ts`](../../src/renderer/src/logic/branch-tree.ts)). Folders start closed, except those holding the current branch or its upstream and the remote folders. Opening or closing one is remembered per repository (localStorage `git-manager:branch-folders:<path>`). On a folder row, → opens it, ← closes it, and Enter or a click toggles it.
   A branch that another worktree has checked out shows a worktree mark. Checking it out offers to open that worktree instead, and it cannot be deleted from here ([Worktrees](worktrees.md#branches-in-other-worktrees)).
2. Create branch modal; checkout by double-clicking anywhere in a branch row except its action buttons (or pressing Enter on it); checkout a remote branch via `git:checkout-remote-branch`; delete after confirming, with a second dialog to force delete when Git refuses. Action hints stay within the branch row for both mouse hover and keyboard focus.
   **Rename…** in a local branch's menu, or F2 on its row, renames it. The branch on the remote keeps its name and stays the upstream; the dialog says so.
3. Sync menu: Fetch, Pull, Push. It opens with its first item focused; ↑ / ↓ go round the items, and Escape closes it and returns focus to Sync.
   A branch without an upstream opens **Publish branch** for destination review. A tracked branch also offers **Push to**. URLs are managed through **Repository → Manage Remotes**; upstreams through the branch’s **⋯ → Tracking** ([Remotes & publishing](remotes-and-publishing.md)).
   After a push, the success line offers **Create pull request** (**Create merge request** on GitLab), which opens the host's page for it in the browser. The same action is in the branch's menu, and for the current branch in the Repository menu.
4. Merge / Rebase (onto another branch; to tidy commits, see [Interactive rebase](interactive-rebase.md)) open a picker of local and remote branches, and are in the menu of every local and remote branch; conflicts open the merge editor.
5. While rebasing, Continue / Skip commit / Abort are available from the merge editor and the Changes pane. While merging (`MERGE_HEAD` exists), Abort merge is available in both, and committing from Changes concludes the merge. A cherry-pick or revert that stopped is continued, skipped or aborted in the same places ([Commit actions](commit-actions.md)).

## Tags

The **Tags** section of the sidebar (collapsed by default, `AppPreferences.tagsExpanded`) lists every tag, with their number in its header.

- **Order.** Newest first: by the date of an annotated tag, or of the commit of a lightweight one. Tags of one moment go by name, with numbers compared as numbers, so v1.10 comes before v1.9. Tags with a `/` are in folders like branches, and folders start closed.
- **Rows.** Annotated tags say "annotated" next to the date. The hint of a row has the kind, the full date and the first line of the message.
- **Show in History.** Enter or a double-click selects the tag's commit, loading history down to it when needed. When the list cannot reach it (more than 10,000 commits down, or not in the current branch's history with **Current branch** set), only that commit is shown and a note above the list says why.
- **Menu** (right-click, Shift+F10 or **⋯**): **Show in history**, **Compare with HEAD**, **Check out this tag** (HEAD is detached, after a question), **New branch here**, **New worktree here…**, **Push tag**, **Delete tag**, **Delete tag … on remote** and **Copy name**. They are the [commit actions](commit-actions.md) for the tag's commit, with the same questions. What has to wait for a running Git action is off and says so in its tooltip, as are the commit actions of a tag that leads to no commit (a tagged file, say).
- **Long lists** show 200 rows, and 200 more with each **Show … more**. The filter searches all tags.

Refreshes only count the tags (`RepoSessionSnapshot.tags`). [`getTags`](../../src/git-worker/ops/tags.ts) reads what they say once the section is open or a filter is set, and again when a tag was added, moved or deleted. It asks one `git cat-file --batch` for all tags it has not read before; what a tag object says never changes, so later calls only list names. `for-each-ref` could give the same fields, but one missing object fails the whole command, and Git for Windows can then hang instead of exiting.

## Key modules & files

| Piece | File |
|---|---|
| Shell / actions | [`src/renderer/src/App.tsx`](../../src/renderer/src/App.tsx), [`RepoSidebar.tsx`](../../src/renderer/src/shell/RepoSidebar.tsx) |
| Tags section | [`TagsSection.tsx`](../../src/renderer/src/shell/TagsSection.tsx), order and hints in [`tag-list.ts`](../../src/renderer/src/logic/tag-list.ts), tags in [`tags.ts`](../../src/git-worker/ops/tags.ts) |
| Create branch | [`src/renderer/src/features/branches/CreateBranchModal.tsx`](../../src/renderer/src/features/branches/CreateBranchModal.tsx) |
| Rename branch | [`RenameBranchModal.tsx`](../../src/renderer/src/features/branches/RenameBranchModal.tsx), name clashes in [`branch-names.ts`](../../src/git-worker/ops/branch-names.ts) |
| Pull request page | [`src/renderer/src/logic/request-page.ts`](../../src/renderer/src/logic/request-page.ts) |
| Branch pick (merge/rebase) | [`src/renderer/src/features/branches/BranchPickModal.tsx`](../../src/renderer/src/features/branches/BranchPickModal.tsx) |
| Branch / sync ops | [`src/git-worker/ops/branches.ts`](../../src/git-worker/ops/branches.ts) |
| Git IPC | [`src/main/ipc/git-handlers.ts`](../../src/main/ipc/git-handlers.ts) |
| Background fetch | When (pure): [`background-fetch-schedule.ts`](../../src/main/background-fetch-schedule.ts); running it: [`background-fetch.ts`](../../src/main/background-fetch.ts); giving way: [`yielding.ts`](../../src/git-worker/yielding.ts); in the window: [`BackgroundFetchProvider.tsx`](../../src/renderer/src/state/BackgroundFetchProvider.tsx) |

## Data touched

- Refs and branch tip commits
- Upstream tracking (`BranchInfo.ahead` / `behind`)
- Remote-tracking names (`RemoteBranchInfo`)
- Tags (`TagInfo`)
- Working tree may gain conflicts from merge/rebase
- Rebase state under `.git` (`isRebaseInProgress`)

## Edge cases & rules

- Deleting a branch asks first. When Git refuses because the branch is not fully merged, a second dialog shows Git's reason and offers to force delete. Merging, rebasing and aborting a merge or rebase also ask first.
- Rename works for any local branch, also one another worktree has checked out: that worktree's HEAD follows. A branch that is being rebased is refused. Where Git ignores case (`core.ignorecase`, as on Windows and macOS), changing only the case of a name works, but a name that differs only in case from another branch, or from another branch's folder, is refused: Git would mix them up. Exact `branch:` words of the history search follow the new name, and the branch's folder opens.
- A new branch is refused for the same name clashes as a rename, in the same words: with `fix/b` there, `Fix/a` would silently become `fix/a`.
- After a rename, a plain Push stops with Git's default settings, because the names here and on the remote differ. The error says to use **Push to**.
- Merge and rebase in the branch menus follow one rule with the commit menu (`canMoveTo` in [`commit-actions.ts`](../../src/renderer/src/logic/commit-actions.ts)): not while another operation is unfinished, and not for the commit the current branch is on. With a remote branch nothing is fetched first, and the confirmation, or the picker, says so.
- The pull request page is offered for github.com, gitlab.com, bitbucket.org and the exact host of a connected self-managed GitLab account; an unknown host gets nothing. No account is needed for the public hosts and nothing is asked from the host. The address is built from a fixed host and the repository's path, so credentials in a remote URL never reach the browser. It is not offered for the remote's default branch (when `origin/HEAD` tells), for a branch missing on the remote, or when the remote has no other known branch.
- Merge/rebase return `{ conflicts: string[] }`; non-empty list opens merge UI.
- Push/pull/fetch require configured remotes. What the credential helper or SSH agent cannot answer, a connected account or a dialog does ([Sign-in for Git](credentials.md)).
- While a fetch, pull or push runs, the toolbar shows Git's current step and percentage with a Cancel button. Cancelling stops Git together with the helpers it started (`git-remote-https`, ssh, the credential manager), so the connection closes; a cancel is not reported as an error.
- A finished fetch, pull or push says so for a few seconds in the bottom right corner: "Pushed main to origin", "main is already up to date", "Fetched, nothing new". With **Create pull request** it stays until it is used, dismissed or followed by another action.
- Common failures are explained in a sentence with what to do next: sign-in or SSH key refused, unknown host key, server not reachable, repository not found, rejected push, uncommitted changes in the way, a leftover lock file, no upstream. **Details** shows Git's own text, and the copy button always copies that. The error stays until it is closed or the same action succeeds.
- One fetch, pull or push runs at a time. Starting another meanwhile (from the menu, say) names the one still running instead. During a fetch you can go on staging and committing ([Working tree](working-tree.md#edge-cases--rules)).
- A fetch, pull or push that produces no output for 5 minutes (a stalled network, or a prompt outside the app; an open sign-in dialog of the app does not count) is stopped with a message saying so.
- Pull fetches the branch's remote, then fast-forwards to its upstream. Only the fetch can be cancelled: updating files cannot be interrupted safely. A branch without an upstream, and a branch that has diverged from it, get their own messages.
- Every user-facing Push entry point reviews a branch’s first publication, including commit-and-push. The review defaults to `origin` (or the only remote) and sets tracking on success. A rejected ordinary push offers Pull or an explicitly chosen force push using `--force-with-lease` and, on Git 2.30+, `--force-if-includes`. Explicit destination pushes keep rejection errors in their dialog. A diverged pull offers merge or rebase.
- Rebase, branch deletion and tag deletion preserve previous tip commits in [Recovery](recovery.md). Reset and amend also save previous commits; hard reset saves tracked edits. The confirmations for rebase, deletion and reset say so, and so does the note under **Amend last commit**.
- After Git reports a successful push, the app checks that the upstream now has the branch's commits (`git rev-list --count @{upstream}..HEAD`). When some are missing, the push is reported as failed, and the message points to `push.default` and `remote.<name>.push`. A remote with its own `push` refspec (Gerrit's `refs/for/*`, say) sends commits elsewhere on purpose, so it is not checked.
- Checkout runs `git checkout <ref> --`, so a name that is not a ref fails instead of restoring same-named files.
- Refs and branch names that look like options (`--exec=…`) are rejected before reaching Git.

## Background fetch

**Preferences → Repositories → Fetch in the background** keeps the ahead/behind counts and remote branches fresh. It is off until you turn it on. The interval is 5, 15, 30 or 60 minutes, 15 at first.

- **What it runs.** The same fetch as **Sync → Fetch**, of the same remotes, without questions (`interactive: false`). It never pulls, merges or changes files.
- **Which repository.** The open one only, as its counts and branches are the ones on screen. The first fetch comes 30 seconds after the repository was opened or the preference turned on, unless one ended less than an interval ago. Your own Fetch and Pull count too. Worktrees of one repository share the schedule.
- **What you see.** The icon of the Sync button turns while it runs. The button's hint and the Sync menu say when the last fetch was, or that one failed. There is no message, dialog or focus change. New commits appear in the history; the selection and the rows in view stay where they are, unless the list is scrolled to its top.
- **It gives way.** An action that cannot run beside a fetch (fetch, pull, push, checkout, merge, rebase and every other change of branches) stops the background fetch and goes on. A fetch whose download is complete gets up to 2 seconds to write its refs first, as Git stopped at that point can leave lock files behind. The scheduler does this, so it holds for every button, menu and shortcut, and for other worktrees of the repository. A fetch that gave way is tried again after a minute. Staging, committing and stashing run beside it.
- **It is put off** while a Git action or transfer runs, during an unfinished merge, rebase, cherry-pick or revert, while the computer is offline, and once the window has been hidden or the computer unused for 30 minutes. It comes soon after the reason is gone. After sleep there is one fetch, however many intervals passed, and the network gets 15 seconds to return.
- **When it fails** it is tried again after one interval, then two, four and so on, up to 2 hours. When the remote wants a sign-in, refuses it, or its SSH host key is not trusted, it stops for this repository and a notice says so once. A fetch, pull or push of yours that works starts it again, and so does turning the preference off and on, or restarting the app.
- **It ends** when you turn it off, open another repository, remove this one, or quit; quitting does not wait for it. **Stop** on a long commit or checkout does not touch it.

## Diagram

```mermaid
sequenceDiagram
  actor User
  participant UI as App
  participant Main as Main IPC
  participant Git as git-worker
  User->>UI: Merge / Rebase / Sync
  UI->>Main: git.merge / rebase / fetch / pull / push
  Main->>Git: operation
  alt conflicts
    Git-->>UI: conflicts[]
    UI->>UI: open MergeEditorModal
  else clean
    Git-->>UI: ok
    UI->>UI: afterGitMutation
  end
```
