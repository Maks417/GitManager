<p align="center">
  <img src="build/icon.svg" alt="" width="96" height="96" />
</p>

<h1 align="center">Git Manager</h1>

<p align="center">
  <strong>History-first Git for the desktop.</strong><br />
  Search the commit graph, review inline or side-by-side diffs, resolve conflicts,<br />
  and clone from GitHub, GitLab or Bitbucket. For Windows, macOS and Linux.
</p>

<p align="center">
  <a href="https://github.com/Maks417/GitManager/actions/workflows/ci.yml"><img src="https://github.com/Maks417/GitManager/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
  <a href="https://github.com/Maks417/GitManager/releases"><img src="https://img.shields.io/github/v/release/Maks417/GitManager?include_prereleases&label=release" alt="Release" /></a>
  <img src="https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-12110F?labelColor=1C1A17" alt="Platforms" />
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-E85D04?labelColor=1C1A17" alt="License" /></a>
</p>

<p align="center">
  <a href="https://maks417.github.io/GitManager/">Website</a> ·
  <a href="#features">Features</a> ·
  <a href="#install">Install</a> ·
  <a href="#connect-host-accounts">Host accounts</a> ·
  <a href="#search-history">Search</a> ·
  <a href="#keyboard">Keyboard</a> ·
  <a href="#build-from-source">Build</a> ·
  <a href="docs/index.md">Docs</a>
</p>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/screenshots/history-dark.png" />
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/screenshots/history-light.png" />
  <img src="docs/assets/screenshots/history-dark.png" alt="Git Manager showing the commit graph of a repository, with the selected commit's changed files and diff in the inspector" />
</picture>

<p align="center"><sub>The commit graph across all branches. Selecting a commit shows its files and diff in the inspector.</sub></p>

## Features

<table>
  <tr>
    <td width="50%" valign="top">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/assets/screenshots/changes-dark.png" />
        <source media="(prefers-color-scheme: light)" srcset="docs/assets/screenshots/changes-light.png" />
        <img src="docs/assets/screenshots/changes-dark.png" alt="Changes view with staged, changed and new files, an inline diff, stashes and the commit form" />
      </picture>
      <p><strong>Working tree</strong><br />Stage, unstage, discard, stash and commit, with an inline or side-by-side diff of each change.</p>
    </td>
    <td width="50%" valign="top">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/assets/screenshots/merge-editor-dark.png" />
        <source media="(prefers-color-scheme: light)" srcset="docs/assets/screenshots/merge-editor-light.png" />
        <img src="docs/assets/screenshots/merge-editor-dark.png" alt="Merge editor with ours, the result and theirs side by side for a conflicted file" />
      </picture>
      <p><strong>Merge editor</strong><br />Jump from conflict to conflict and resolve each in place, with ours, the result and theirs colored and scrolling together.</p>
    </td>
  </tr>
</table>

| Feature | What it does |
|---|---|
| **History-first graph** | Large commit topology with search, branch filter, and inline or side-by-side diffs |
| **Working tree** | Stage whole files, folders, hunks or lines; see changed files as a list or a folder tree; commit with a message draft saved per repository; stash with a message and look inside a stash |
| **Branches & sync** | Create/switch/rename branches, merge/rebase with local and remote branches, fetch, pull and push, or fetch in the background (off by default); open the page for a new pull request on GitHub, GitLab or Bitbucket; filter thousands of branches and browse them in folders; configure remotes and choose publication destinations |
| **Tags** | Browse tags in the sidebar, newest first: show one in the history, check it out, branch from it, push or delete it |
| **Worktrees** | Check out branches in folders of their own: create, open, lock and remove worktrees, and see which branches other worktrees hold |
| **Reference comparison** | Compare branches, tags or commits as exact snapshots or changes since their common ancestor |
| **Recovery** | Restore tracked-change backups and dropped stashes, and create branches from saved commits or recent HEAD history |
| **Commit actions** | Check out, cherry-pick, revert, reset, compare, and create, push or delete tags from a commit's menu |
| **Interactive rebase** | Reorder, squash, fix up, reword and drop your newest commits in one dialog, with a backup saved first |
| **File history & blame** | Follow a file across renames and see which commits introduced its lines |
| **Merge editor** | Three-way conflict resolution: colored conflicts and scrollbar marks, F7 navigation, inline accept actions, panes that scroll together, columns or stacked layout |
| **Submodules & Git LFS** | Shows changed submodules and Git LFS files in plain words instead of as pointer text; it does not update submodules or download LFS files |
| **Your editor & terminal** | Open files and repositories in the editor and terminal you choose in Preferences |
| **Any window size** | Reopens where you left it, and works from a full screen down to a 760×520 window |
| **Host accounts** | GitHub, GitLab (including self-managed instances), and Bitbucket for browsing and cloning |
| **Sign-in** | Asks for passwords, tokens, and SSH passphrases when Git needs them, or uses your connected account |
| **Add repositories** | Pick a local folder, or drop one or more on the window |
| **New repository** | Create a repository with its initial branch and a first README commit |
| **Clone** | HTTPS or SSH from URL or linked host listings, with progress and cancel |
| **Auto-updates** | Updates itself from [GitHub Releases](https://github.com/Maks417/GitManager/releases) on Windows and Linux; on macOS, install new versions from the releases page |

## Install

Download the latest build from **[Releases](https://github.com/Maks417/GitManager/releases)**:

| Platform | Download |
|---|---|
| **Windows** (x64, Arm64) | Installer (`.exe`) |
| **macOS** (Apple silicon, Intel) | Disk image (`.dmg`) or `.zip`: `mac-arm64` for Apple silicon, `mac-x64` for Intel |
| **Linux** (x64) | `.AppImage` for any distribution, or `.deb` for Ubuntu and Debian |

Builds are not code-signed yet, so the first launch needs one extra step:

- **Windows:** if SmartScreen appears, choose **More info → Run anyway**.
- **macOS:** try to open the app once, then go to **System Settings → Privacy & Security** and choose **Open Anyway**. Or run `xattr -cr "/Applications/Git Manager.app"`.
- **Linux:** make the AppImage executable (`chmod +x Git-Manager-*.AppImage`), or install the package with `sudo apt install ./Git-Manager-*.deb`.

On Windows and Linux the app then updates itself from the same releases. macOS updates need a signed build, so for now the app only tells you about a new version, and you install it from the releases page.

### Verify a download

From 1.4.0 on, every release has a `SHA256SUMS.txt` with the checksum of every installer. Download it to the same folder and run there:

- **Windows** (PowerShell; the file you downloaded must be listed with `True`):

  ```powershell
  Get-Content SHA256SUMS.txt | ForEach-Object { $sum, $file = $_ -split '  '; if (Test-Path $file) { "$file $((Get-FileHash $file).Hash -eq $sum)" } }
  ```

- **macOS:** `shasum -a 256 -c --ignore-missing SHA256SUMS.txt`
- **Linux:** `sha256sum -c --ignore-missing SHA256SUMS.txt`

A checksum shows that the download is complete. To check that a file was built from this repository by its release workflow, use the [GitHub CLI](https://cli.github.com):

```bash
gh attestation verify <file> --repo Maks417/GitManager
```

### Requirements

- **Windows** 10 or 11, **macOS** 13 or later, or **Linux** x64
- **System Git 2.23 or newer** on `PATH`, or set `GIT_MANAGER_GIT_PATH` to a Git binary

The app probes for Git at startup and guides you to install it if missing. With an older Git it shows a banner: most things still work, but branches checked out in other worktrees are not marked.

## Connect host accounts

Use **File → Accounts**, or **Connect GitHub / GitLab / Bitbucket** on the welcome screen, to link GitHub, GitLab (GitLab.com or your own instance), or Bitbucket. The app uses OS secure storage when available and marks accounts whose tokens were stored without OS encryption. It lists remote repos so you can clone them (HTTPS or SSH).

1. Open **File → Accounts**.
2. Choose a provider.
3. Paste a personal access token (for a self-managed GitLab, also enter its address; for Bitbucket: an Atlassian API token plus your Atlassian account email).
4. Click **Connect**.
5. Select an account in the list to load remote repositories, then **Clone** a repo.

| Provider | Credential | Notes |
|---|---|---|
| **GitHub** | [Personal access token](https://github.com/settings/tokens) | Classic or fine-grained. Needs permission to read your profile and list repositories (private repos need repo access). |
| **GitLab** | [Personal access token](https://gitlab.com/-/user_settings/personal_access_tokens) | Needs API access to read your user and projects (e.g. `read_api`). For a self-managed instance, create the token there and enter the instance's HTTPS address, e.g. `https://gitlab.example.com`; leave the address empty for `gitlab.com`. |
| **Bitbucket** | [API token](https://id.atlassian.com/manage-profile/security/api-tokens) | Enter your Atlassian account **email** plus the API token (Bitbucket app passwords were retired). Needs read access to your account and repositories. |

Clone, fetch, and push use the sign-in Git already has: **HTTPS** through its credential helper, **SSH** through your agent and keys. When that is not enough, the app signs in with the connected account's token (HTTPS, that host only) or asks you ([Sign-in for Git](docs/features/credentials.md)). For that, give the token the right to read and write repositories.

More detail: [`docs/features/host-accounts.md`](docs/features/host-accounts.md).

## Search history

To review a whole feature branch, use **Compare** above History, enter a base and target, and leave **Changes since common ancestor** checked. Uncheck it to compare exact snapshots. A commit's actions menu also offers **Compare with HEAD**. [Reference comparison](docs/features/reference-comparison.md) explains the modes.

Type in the search box above the history and press Enter. Search runs in Git across all branches, unless you narrow it:

| Search | Finds |
|---|---|
| `fix login` | Commits whose message contains the text, ignoring case |
| `author:Ada` | Commits by that author |
| `3f2c1ab` | That commit (7–40 hex digits) |
| `branch:main` | The history of `main`, together with remote-tracking copies such as `origin/main` |
| `branch:feature/*` | The history of every branch the pattern matches (`*` and `?` are wildcards) |
| `branch:main fix` | A branch filter combined with a message search |

While you type, matching branches are suggested: <kbd>↑</kbd> / <kbd>↓</kbd> to pick one, <kbd>Enter</kbd> to show that branch, <kbd>Alt</kbd>+<kbd>Enter</kbd> (<kbd>Option</kbd>+<kbd>Enter</kbd> on macOS) to jump to its tip. Each branch in the sidebar also has **Show only this branch** and **Jump to tip**.

More detail: [`docs/features/history-graph.md`](docs/features/history-graph.md).

## Publish and recover work

**Repository → Manage Remotes** adds or edits remote URLs. **Sync → Publish branch** or **Push to** sends the current branch to a remote and destination branch you choose, and **Tracking** in a branch's menu changes its upstream. The server repository must already exist. Fetch to load its branches before choosing an upstream. See [Remotes & publishing](docs/features/remotes-and-publishing.md).

Commit messages restore after switching views or repositories and after restarting. Successful commits clear their draft; failed commits keep it.

**Repository → Recovery** (also above History) lists previous commits, tracked-change snapshots and dropped stashes, saved before amend, reset, rebase, branch or tag deletion, tracked discard and stash drop. Create a branch to recover a commit. Restore a snapshot or stash onto a clean working tree/index to recover its edits. Backups are kept for 90 days, up to the newest 300. Untracked files discarded from Changes are in the Trash. See [Recovery](docs/features/recovery.md) for limits and retention.

## Keyboard

The window reopens at its last place, size and maximized/full-screen mode. On startup, it opens saved repositories directly; repository setup appears when the saved list is empty.

**Help → Keyboard Shortcuts** (<kbd>Ctrl</kbd>+<kbd>/</kbd>) lists all of these in the app, with a filter.

Shortcuts with <kbd>Ctrl</kbd> use <kbd>⌘</kbd> on macOS. Push has none on purpose:

| Key | Where | Does |
|---|---|---|
| <kbd>Ctrl</kbd>+<kbd>/</kbd> | General | Show the keyboard shortcuts |
| <kbd>Ctrl</kbd>+<kbd>,</kbd> | General | Open Preferences (Settings on macOS) |
| <kbd>Ctrl</kbd>+<kbd>1</kbd> | General | Show History |
| <kbd>Ctrl</kbd>+<kbd>2</kbd> | General | Show Changes |
| <kbd>Ctrl</kbd>+<kbd>F</kbd> | General | Go to the history search; in Changes, to the file filter |
| <kbd>Ctrl</kbd>+<kbd>N</kbd> | General | New repository |
| <kbd>Ctrl</kbd>+<kbd>O</kbd> | General | Add a local repository |
| <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>O</kbd> | General | Clone a repository |
| <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>F</kbd> | General | Fetch |
| <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>L</kbd> | General | Pull |
| <kbd>Ctrl</kbd>+<kbd>B</kbd> | General | Show or hide the sidebar |
| <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>D</kbd> | General | Dock the inspector at the bottom or on the right |
| <kbd>Ctrl</kbd>+<kbd>+</kbd> / <kbd>Ctrl</kbd>+<kbd>−</kbd> / <kbd>Ctrl</kbd>+<kbd>0</kbd> | General | Zoom in / zoom out / actual size |
| <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>B</kbd> | Sidebar | Filter branches and tags |
| <kbd>Ctrl</kbd>+<kbd>Enter</kbd> | Changes | Commit, from the commit message box |
| <kbd>Ctrl</kbd>+<kbd>S</kbd> | Merge editor | Save and stage the result |
| <kbd>Ctrl</kbd>+<kbd>Z</kbd> | Merge editor | Undo the last edit or resolution |

Most of the other keys act on the part of the window that has the focus (<kbd>Alt</kbd> is <kbd>Option</kbd> on macOS):

| Key | Where | Does |
|---|---|---|
| <kbd>F6</kbd> / <kbd>Shift</kbd>+<kbd>F6</kbd> | General | Go to the next / previous part of the window: sidebar, history or changes, inspector, search |
| <kbd>F11</kbd> | General | Turn full screen on or off |
| <kbd>Enter</kbd> | Sidebar | Open the repository, check out the branch, show the tag in History, or open or close the folder |
| <kbd>→</kbd> / <kbd>←</kbd> | Sidebar | Open / close a folder of branches or tags |
| <kbd>F2</kbd> | Sidebar | Rename the branch |
| <kbd>Esc</kbd> | Sidebar | Clear the branch filter |
| <kbd>Enter</kbd> | History | Go from the commit list to the commit's files |
| <kbd>Esc</kbd> | History | Go back from the commit's files to the commit list |
| <kbd>K</kbd> / <kbd>R</kbd> / <kbd>S</kbd> / <kbd>F</kbd> / <kbd>D</kbd> | History | Edit commits: keep, reword, squash, fix up or drop the commit |
| <kbd>Alt</kbd>+<kbd>↑</kbd> / <kbd>Alt</kbd>+<kbd>↓</kbd> | History | Edit commits: move the commit up / down |
| <kbd>Alt</kbd>+<kbd>Enter</kbd> | History | Search suggestions: go to the tip of the branch |
| <kbd>Esc</kbd> | History | Search box: close the suggestions, then clear the search |
| <kbd>Enter</kbd> | Changes | Stage or unstage the file |
| <kbd>Space</kbd> | Changes | Check or uncheck the file, or every file in the folder |
| <kbd>Delete</kbd> / <kbd>Backspace</kbd> | Changes | Discard the file's unstaged changes, after a confirmation |
| <kbd>Esc</kbd> | Changes | Clear the file filter, then go back to the files |
| <kbd>Alt</kbd>+<kbd>↓</kbd> / <kbd>Alt</kbd>+<kbd>↑</kbd> | Diff | Go to the next / previous change |
| <kbd>Tab</kbd> / <kbd>Shift</kbd>+<kbd>Tab</kbd> | Diff | Leave the diff, forwards / backwards |
| <kbd>F7</kbd> / <kbd>Shift</kbd>+<kbd>F7</kbd> | Merge editor | Go to the next / previous conflict |
| <kbd>↑</kbd> / <kbd>↓</kbd> | Dialogs and lists | Move through commits, files, repositories, branches and menus |
| <kbd>Page Up</kbd> / <kbd>Page Down</kbd> | Dialogs and lists | Move a page up / down |
| <kbd>Home</kbd> / <kbd>End</kbd> | Dialogs and lists | Go to the first / last row |
| <kbd>→</kbd> / <kbd>←</kbd> | Dialogs and lists | File tree: open the folder or go into it / close it or go to its parent |
| <kbd>Enter</kbd> | Dialogs and lists | File tree: open or close the folder |
| <kbd>Shift</kbd>+<kbd>F10</kbd> / <kbd>Menu</kbd> | Dialogs and lists | Open the row's menu |
| <kbd>Enter</kbd> | Dialogs and lists | Confirm the dialog, unless it deletes or discards something |
| <kbd>Esc</kbd> | Dialogs and lists | Close the dialog or menu |
| <kbd>←</kbd> / <kbd>→</kbd> / <kbd>↑</kbd> / <kbd>↓</kbd> | Dialogs and lists | Resize the focused divider or column edge (with Shift: bigger steps) |
| <kbd>Home</kbd> / <kbd>End</kbd> | Dialogs and lists | Make it as small / as large as it goes |

## Troubleshooting

[Troubleshooting](docs/troubleshooting.md) covers Git that is not found, blocked first launches, sign-in and SSH keys, late updates on Linux, and lost work. Report bugs in [Issues](https://github.com/Maks417/GitManager/issues) and security problems as [SECURITY.md](SECURITY.md) says.

Git Manager keeps a log of errors, failed or slow Git commands and crashes. For a bug report:

- **Help → Copy Diagnostics** copies the app, system and Git versions with the last 200 log lines, ready to paste. Your home folder is written as `~` there. "Diagnostics copied" confirms it.
- **Help → Open Logs Folder** opens the folder with the full log, `git-manager.log`, and up to two older files.

The log stays on your computer unless you share it. Commit messages, passwords in addresses and the usual kinds of access tokens are left out. Repository paths, branch and file names and remote addresses are not, so read it through before posting it.

To log every Git command as well, start the app with the environment variable `GIT_MANAGER_LOG=debug`.

## Privacy

Git Manager sends no telemetry and has no server of its own. It goes online only for these:

- **Update checks** ask GitHub Releases at start and about every 6 hours. Turn them off in Preferences → Updates.
- **Host accounts** ask GitHub, GitLab or Bitbucket when you connect an account or select it to list its repositories.
- **Git** talks to your remotes when you fetch, pull, push or clone, and every few minutes if you turn on **Fetch in the background**.

[Privacy](docs/privacy.md) has the details, and says where tokens, settings and logs are stored.

## Build from source

Requires [Node.js](https://nodejs.org/) 22 and Git 2.23 or newer.

```bash
npm install
npm run dev
```

```bash
npm test
npm run typecheck
npm run lint
```

### Package

```bash
npm run dist        # current platform
npm run dist:win
npm run dist:mac
npm run dist:linux
```

Pushing a `v*` tag that matches `package.json` runs [`.github/workflows/release.yml`](.github/workflows/release.yml): it builds all three platforms, adds checksums and a build attestation, and publishes the release with the built-in `GITHUB_TOKEN` after the required Windows and macOS jobs succeed; Linux is optional. Release notes come from `docs/releases/<version>.md` when present. Signing is optional: add `MAC_CSC_LINK`, `MAC_CSC_KEY_PASSWORD` and `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID` for a notarized macOS build, or `WIN_CSC_LINK`, `WIN_CSC_KEY_PASSWORD` for Windows. Without them macOS builds are ad-hoc signed. See [release preparation](docs/releases.md) and the [1.3.0 release notes](docs/releases/1.3.0.md). The website in [`site/`](site/) deploys through [`.github/workflows/pages.yml`](.github/workflows/pages.yml).

## Architecture

| Layer | Role |
|---|---|
| `src/main` | Electron main — IPC, menus, secure storage, updater |
| `src/preload` | Narrow `contextBridge` API (`window.gitManager`) |
| `src/git-worker` | Git CLI runner and repository operations |
| `src/history-core` | Commit-graph layout and search helpers |
| `src/merge-core` | Conflict region model |
| `src/renderer` | History-first React UI |

```mermaid
flowchart LR
  subgraph renderer [Renderer]
    UI[App + shell + features]
  end
  subgraph bridge [Preload]
    API["window.gitManager"]
  end
  subgraph main [Main process]
    IPC[ipc handlers]
    Store[userData state]
    Prov[providers]
    Upd[updater]
  end
  subgraph git [Git worker]
    Runner[runGit]
    Ops[ops/*]
  end
  UI --> API
  API -->|ipcRenderer.invoke| IPC
  IPC --> Ops
  Ops --> Runner
  Runner -->|spawn| GitCLI[(system / GIT_MANAGER_GIT_PATH)]
  IPC --> Store
  IPC --> Prov
  Prov -->|HTTPS| HostAPIs[(GitHub / GitLab / Bitbucket)]
  IPC --> Upd
  Upd -->|electron-updater| GHReleases[(GitHub Releases)]
```

Opening a repository lands on **History**. The graph uses most of the workspace; selecting a commit shows files and a Monaco diff, inline or side by side, with syntax colors for the file's language (the palette button turns them off). The buttons beside it wrap long lines and ignore whitespace changes.

Full write-up: [`docs/architecture.md`](docs/architecture.md).

## Documentation

| Doc | What's inside |
|---|---|
| [Docs index](docs/index.md) | Entry point for all project docs |
| [Architecture](docs/architecture.md) | Components, data flow, diagrams |
| [Domain model](docs/domain-model.md) | Entities and invariants |
| [Brandbook](docs/brandbook.md) | Ink & Ember design system |
| [Repository management](docs/features/repository-management.md) | Open, create, clone, remove |
| [Troubleshooting](docs/troubleshooting.md) | Known problems and what to do |
| [Privacy](docs/privacy.md) | What goes over the network, what is stored where |
| [History graph](docs/features/history-graph.md) | Topology UI |
| [Commit actions](docs/features/commit-actions.md) | Cherry-pick, revert, reset, checkout, tags |
| [Interactive rebase](docs/features/interactive-rebase.md) | Reorder, squash, fix up, reword and drop commits |
| [File history](docs/features/file-history.md) | One file's commits, across renames |
| [Blame](docs/features/blame.md) | The commit behind each line |
| [Working tree](docs/features/working-tree.md) | Changes & commits |
| [Branches & sync](docs/features/branches-and-sync.md) | Branch ops and remotes |
| [Worktrees](docs/features/worktrees.md) | Branches checked out in folders of their own |
| [Remotes & publishing](docs/features/remotes-and-publishing.md) | Remote URLs, upstreams and publication destinations |
| [Reference comparison](docs/features/reference-comparison.md) | Exact snapshots and feature-branch review |
| [Recovery](docs/features/recovery.md) | Saved commits, tracked-change snapshots and reflog |
| [Keyboard shortcuts](docs/features/keyboard-shortcuts.md) | The shortcut list and its dialog, menu item states |
| [Merge editor](docs/features/merge-editor.md) | Conflict resolution |
| [Host accounts](docs/features/host-accounts.md) | GitHub / GitLab / Bitbucket |
| [Preferences](docs/features/preferences.md) | Settings, external editor and terminal |
| [Auto-updates](docs/features/auto-updates.md) | Release updates |

## License

[MIT](LICENSE)
