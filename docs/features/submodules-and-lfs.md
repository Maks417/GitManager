# Feature: Submodules & Git LFS

## Purpose

Show submodules and Git LFS files for what they are. For both, Git keeps only a small reference: the id of a commit in another repository, or a pointer to content stored elsewhere. As text diffs those say nothing useful, so the app shows a short summary instead.

The app only shows them. It does not update, initialize or fetch submodules, and does not install Git LFS or download its files: use `git submodule update` and `git lfs pull` for that.

## Submodules

Rows have a **Submodule** badge in Changes, in the files of a commit, in Compare and in the files of a stash. In Changes its tooltip says what differs in the folder. The summary in place of the diff shows:

- the commits before and after, with their subjects when the submodule is checked out and has them, else the ids alone;
- **new commits**, **rewound** (moved back to an older commit), or both when the two commits are on different lines, with up to 20 commits of each;
- **added** and **removed**;
- **modified content** and **untracked content**: files changed or new inside the submodule;
- that it is **not checked out**, where only ids can be shown. In Changes a submodule that is not checked out is no change, so it has no row.

What the actions do:

| Action | On a submodule |
|---|---|
| Stage, Unstage | Record or take back the commit that is checked out in the submodule, as a whole. There are no hunks or lines. |
| Stage, with only modified or untracked content | Off: Git has nothing to record until those files are committed inside the submodule. **Stage all** leaves it out. |
| Discard | Off, with the reason. `git restore` does not touch the files of a submodule, and what is changed in there belongs to another repository, where the app has no recovery backup. Add it as a repository and discard there. |
| Add as repository | Opens the submodule as a repository of its own, after the same question about settings that run programs as for any other folder ([Repository management](repository-management.md)). |
| Open in editor, Open in terminal, Show in folder | Open its folder. |
| File history, Blame | Not offered. |

A conflict in a submodule is settled in the [merge editor](merge-editor.md) by taking ours or theirs. That records the commit of that side; what is checked out in the submodule stays as it is.

### Repositories that are not submodules

A repository inside the work tree that `.gitmodules` does not name has a **Nested repo** badge and says "Not a submodule". Staging it is refused with the reason, also as part of a new folder: Git would record a commit id without the files or where to get them. Add it with `git submodule add`, or list it in `.gitignore`.

Discarding a new one moves the folder to the Trash, and the confirmation says that it is a whole repository. When a repository took the place of a tracked file, Discard is off: bringing the file back would make Git delete the repository.

## Git LFS

A file is recognized by its content: a pointer as the [LFS specification](https://github.com/git-lfs/git-lfs/blob/main/docs/spec.md) describes it. Its diff is replaced by a **Git LFS file** summary such as "LFS file changed: 12.3 MB → 14.1 MB", with the start of both content ids. Two pointers to the same content say "unchanged content". When one side is the real content, as in the work tree with Git LFS installed, its size on disk is shown.

- File lists have no LFS badge: telling a pointer needs the content of every listed file.
- Images in LFS show the summary, without a preview: at least one side is only a pointer.
- LFS files are staged and discarded as a whole. A part of a pointer names no content.
- File history lists the commits that changed the pointer, which are those that changed the file. Blame is not available.
- In a conflict, take ours or theirs.

### Filters

The app never calls Git LFS itself. When it stages, checks out or stashes, Git runs the filters set up on the computer (`filter.lfs.*`), as in a terminal, so staging an LFS file stores a pointer. The settings the app forces on every Git command do not touch filters. Filters set by a repository itself are among the settings it asks about before adding the repository; the standard ones that `git lfs install --local` writes are not asked about.

When the filters are set up but Git LFS is missing, Git refuses to stage or check out such files, and the error says to install it ([Troubleshooting](../troubleshooting.md#git-lfs-is-not-installed)).

## Key modules & files

| Piece | File |
|---|---|
| Submodule and nested repository reads | [`src/git-worker/ops/submodules.ts`](../../src/git-worker/ops/submodules.ts) |
| LFS sides of a diff, pointer parser | [`src/git-worker/ops/lfs.ts`](../../src/git-worker/ops/lfs.ts), [`src/shared/lfs-pointer.ts`](../../src/shared/lfs-pointer.ts) |
| Flags in status, refusals | [`src/git-worker/ops/status.ts`](../../src/git-worker/ops/status.ts) |
| Summary and its texts | [`src/renderer/src/features/diff/WholeFileSummary.tsx`](../../src/renderer/src/features/diff/WholeFileSummary.tsx), [`src/renderer/src/logic/whole-file-summary.ts`](../../src/renderer/src/logic/whole-file-summary.ts) |
| Row badge | [`src/renderer/src/components/ui/RepoFolderBadge.tsx`](../../src/renderer/src/components/ui/RepoFolderBadge.tsx) |
| Which actions apply | [`src/renderer/src/logic/changes-scope.ts`](../../src/renderer/src/logic/changes-scope.ts) |
| IPC | `repo:add-nested`; fields of `StatusEntry`, `FileChange`, `DiffResult`, `ConflictFile` and `MergeSides` |

## Edge cases & rules

- Submodules are told by mode `160000` in `git status --porcelain=v2` and `git diff --raw`, not by `.gitmodules`, which can be missing or out of date.
- In a submodule the app itself runs only `git rev-parse`, `git rev-list` and `git log`, with fetching of missing objects off. A folder that is a link, or whose repository is outside the work tree, is not read.
- Status looks into every submodule, as `git status` does by default, so modified content is seen. Git starts a process for each one, which takes time with many submodules: on a Windows computer, about 1.7 s for 20 clean ones, and 0.2 s when it does not look into them. Git's own setting `submodule.<name>.ignore = dirty` turns that off for one.
- Restoring a [Recovery](recovery.md) backup needs a clean work tree, but changed files inside a submodule do not count: the backup does not touch them.
- When a file became a submodule or the other way round, the summary covers only the submodule.
