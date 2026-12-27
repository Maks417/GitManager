# Troubleshooting

## Git was not found

Git Manager uses the Git installed on your computer. Install it from [git-scm.com](https://git-scm.com/downloads), then press **Check again** in the app. On macOS, `xcode-select --install` also installs one.

The app looks at `GIT_MANAGER_GIT_PATH` first, then on `PATH`, and on Windows also in the folders Git for Windows installs to. To use another Git, set `GIT_MANAGER_GIT_PATH` to the full path of the program and start the app again.

## "Git … is older than 2.23"

The banner stays until you close it. Most things still work, but branches checked out in other worktrees are not marked. Update Git, then restart the app.

## The system blocks the first launch

Builds are not signed with a certificate yet, so Windows and macOS do not know their publisher. Download them only from the [releases page](https://github.com/Maks417/GitManager/releases).

- **Windows:** SmartScreen shows "Windows protected your PC". Choose **More info → Run anyway**.
- **macOS:** open the app once, then go to **System Settings → Privacy & Security** and choose **Open Anyway**. Or run `xattr -cr "/Applications/Git Manager.app"` in a terminal.
- **Linux:** make the AppImage executable with `chmod +x`.

On macOS the app cannot update itself for the same reason. It tells you about a new version, and you install it from the releases page ([Auto-updates](features/auto-updates.md)).

## Sign-in and SSH keys

Git runs in the background, where it cannot ask questions in a terminal, and the app has no password dialog yet. Host accounts do not help here: they only list repositories to clone.

- **HTTPS:** Git needs a credential helper that has your sign-in or can ask for it in a window of its own. Git for Windows comes with [Git Credential Manager](https://github.com/git-ecosystem/git-credential-manager), which also runs on macOS and Linux. Fetch once in a terminal to save the sign-in.
- **SSH:** the key must be loaded in your SSH agent (`ssh-add`), or have no passphrase.
- **"This computer does not know the SSH key of this server yet":** connect once in a terminal, for example `ssh -T git@github.com`, check the key and accept it.

A fetch, pull, push or clone without any output for 5 minutes is stopped. A prompt that nobody can see is a common reason.

## Git LFS is not installed

"This repository uses Git LFS, which is not installed on this computer" appears when Git is set up to run Git LFS but cannot find it. Install it from [git-lfs.com](https://git-lfs.com), restart the app so that it finds the program, and try again.

An LFS file that is only a small text starting with `version https://git-lfs.github.com/spec/v1` in your folder was not downloaded. The app does not download it: run `git lfs install`, then `git lfs pull` in a terminal ([Submodules & Git LFS](features/submodules-and-lfs.md)).

## Changes show up late

The app watches the open repository for changes. When it cannot, it checks every 5 seconds while its window has the focus, and a banner says why.

**Linux:** the limit on watched folders may be used up. This raises it:

```bash
echo fs.inotify.max_user_watches=524288 | sudo tee /etc/sysctl.d/60-git-manager.conf && sudo sysctl --system
```

Then switch to another repository and back, or restart the app.

- "Closing other programs that watch many files may bring instant updates back" means that too many files are open.
- After a network drive was disconnected, the app tries to watch the repository again every minute.
- When no banner shows, check that **Watch files for changes** is on in Preferences → Repositories.

## Getting lost work back

- **Repository → Recovery** has backups from before a reset, rebase, amend, discard, branch deletion or stash drop made in the app. They are kept for 90 days, up to the newest 300 ([Recovery](features/recovery.md)).
- **Untracked files** you discarded are in the Recycle Bin or Trash.
- Work changed by other programs is not backed up by the app. The same dialog lists recent HEAD history, which also covers commits made elsewhere.

## An action does not finish

After 10 seconds the app shows "Git is still working" with **Stop**. A hook, a signing prompt or a large download is usually the reason. Fetch, pull and push have their own **Cancel** in the toolbar.

"Another Git process is working in this repository": wait for it. If none is running, delete the lock file the message names.

## The window opens in the wrong place

The window reopens where it was. If that screen is gone or smaller now, the window moves onto the nearest one and shrinks if it has to. This happens at start, so restart the app after changing screens. To begin again with the default size, quit the app and delete `state/window.json` in [its folder](privacy.md#what-is-kept-on-your-computer).

## Logs and bug reports

- **Help → Copy Diagnostics** copies versions and the last 200 log lines. Your home folder is written as `~`, but repository, branch and file names are in there: read it before you post it.
- **Help → Open Logs Folder** opens the folder with `git-manager.log` and up to two older files. It is `%APPDATA%\git-manager\logs` on Windows, `~/Library/Application Support/git-manager/logs` on macOS and `~/.config/git-manager/logs` on Linux.
- To log every Git command, start the app with `GIT_MANAGER_LOG=debug`.

Report bugs in [Issues](https://github.com/Maks417/GitManager/issues). For a security problem, follow the [security policy](../SECURITY.md) instead.
