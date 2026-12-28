# Privacy

Git Manager sends no telemetry, usage statistics or crash reports, and has no server of its own. This page lists what goes over the network and what is kept on your computer.

## What goes over the network

| What | Where to | When | How to stop it |
|---|---|---|---|
| Update check, and the update itself | GitHub Releases of this project | 2.5 seconds after the app starts and about every 6 hours while it is open; also on **Help → Check for Updates** and **Check now** | Turn off **Check for updates automatically** in Preferences → Updates |
| Host accounts: your profile and repository list, asked for with your token | `api.github.com`, `gitlab.com` or your GitLab address, `api.bitbucket.org` | When you connect an account, and when you click a connected account | Do not connect one, or disconnect it |
| Git | The remotes of your repositories | When you fetch, pull, push, publish or clone, or push or delete a tag on a remote | Do not use those actions |
| Git, in the background; off by default | The remotes of the open repository | Every 5 to 60 minutes while the app is open, when you have turned it on ([Background fetch](features/branches-and-sync.md#background-fetch)) | Turn off **Fetch in the background** in Preferences → Repositories |

- Only installed builds check for updates; a build started from source does not. On Windows and Linux a new version downloads by itself. macOS builds without a Developer ID only report it.
- Host requests identify the app as `GitManager`, carry no cookies, and send the token only to the account's own host ([Host accounts](features/host-accounts.md)).
- Git gets a connected account's token when it asks for a password for exactly that host over HTTPS ([Sign-in for Git](features/credentials.md)).
- Git runs as your own Git does. Its configuration, hooks, credential helper and SSH may use the network too, and in a partial clone Git loads missing files when they are needed.
- Links, such as those in the release notes, open in your browser when you click them.
- The app's window cannot load anything from the network. Pictures of authors are not fetched.

GitHub and the other hosts see your IP address, as with any request. Their own privacy policies apply.

The [website](https://maks417.github.io/GitManager/) is separate from the app. It is hosted on GitHub Pages, loads its fonts from Google Fonts and asks `api.github.com` for the latest release.

## What is kept on your computer

Everything of the app is in one folder: `%APPDATA%\git-manager` on Windows, `~/Library/Application Support/git-manager` on macOS, `~/.config/git-manager` on Linux.

| What | Where |
|---|---|
| Repository list, preferences, window position | `repositories.json`, `preferences.json` and `window.json` in `state/` |
| Accounts and tokens | `state/accounts.json` |
| Unfinished commit messages, open branch folders | The window's local storage |
| Two scripts through which Git asks for a sign-in; no passwords in them | `askpass/` |
| Log | `logs/` |
| Recovery backups | In each repository, under `refs/git-manager/recovery/` ([Recovery](features/recovery.md)) |

**Tokens** are encrypted with the system's key store: DPAPI on Windows, the Keychain on macOS, a secret store such as GNOME Keyring or KWallet on Linux. Where there is none, they are only encoded, not encrypted, and the Accounts dialog marks the account with "token stored without OS encryption". The email of a Bitbucket account is not encrypted. **Disconnect** deletes the token here; revoke it at the host to make it useless elsewhere.

Passwords, tokens and passphrases you enter when Git asks go to Git and are not stored by the app. Git passes sign-ins that worked over HTTPS, a connected account's token included, to the credential helper you have set up, which may keep them. **Disconnect** does not remove them there.

## The log

The log records versions, errors, crashes, and Git commands that failed, were stopped or took over 2 seconds. It is at most three files of about 1 MB and never leaves your computer by itself.

- **Left out:** commit messages (only their length), file contents, passwords in addresses, sign-in questions and answers, authorization headers and the usual kinds of access tokens.
- **Included:** paths of repositories, branch and file names, remote addresses, and the error text Git prints.

**Help → Copy Diagnostics** puts versions and the last 200 log lines on the clipboard, with your home folder written as `~`. Read it before you post it. How the log works is in [Architecture](architecture.md#diagnostics).
