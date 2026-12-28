# Security policy

## Supported versions

Only the [latest release](https://github.com/Maks417/GitManager/releases/latest) gets security fixes. Update before you report, and check that the problem is still there.

## Reporting a vulnerability

Please do not open a public issue. Report it privately on GitHub: open the repository's **Security** tab and choose [**Report a vulnerability**](https://github.com/Maks417/GitManager/security/advisories/new). Only you and the maintainers can read the report.

Include:

- the app version (**Help → About**; on macOS **Git Manager → About**), your system and your Git version
- what an attacker can do, and what they need for it (a prepared repository, a remote server, local access)
- the steps to reproduce it, with a small example repository or files if you can
- whether it is already known elsewhere

Remove tokens and private names from logs and screenshots first.

## What to expect

You get an answer in the report itself. There is no guaranteed response time and no bug bounty. If the problem is confirmed, it is fixed in a new release, and the advisory is published after that, with credit to you unless you prefer otherwise. Please keep the details private until then.

## What the app protects against

- **A page or script error in the window.** The window runs sandboxed, without Node.js, cannot navigate elsewhere and may not load anything from the network. It reaches the system only through checked requests, and those work only in repositories on your list.
- **File paths that lead out of a repository.** Reads and writes the app does itself stay in the work tree, links included, and out of `.git`.
- **A folder whose settings run programs.** Before **Add Local Repository** or a dropped folder is added, the app lists settings of its own that would run programs when the repository is shown or synced, and asks.
- **Leaking tokens.** Host tokens are encrypted by the system where it can, are never handed back to the window, and go only to the account's own host over HTTPS. Git gets one only when it asks for the password of exactly that host and checks its certificate. Credentials are taken out of the log.
- **Faked sign-in questions.** The dialog shows the words of a server as plain text, names the repository from the app's own knowledge, and warns when the host is not one of its remotes. An unknown SSH server is never accepted without your click. The channel Git asks through needs a random secret made for that one operation ([how it works](docs/features/credentials.md)).
- **Changing the app from outside.** The packaged program ignores `NODE_OPTIONS`, `ELECTRON_RUN_AS_NODE` and `--inspect`. On Windows and macOS it also checks its code archive against a hash in the program.
- **Web permissions.** Camera, microphone, location, notifications and the rest are refused. Only the clipboard is allowed, for copy and paste.

[Architecture](docs/architecture.md#cross-cutting-concerns) describes how each of these works.

## What it does not protect against

- **Unsigned builds.** Releases are not signed with a publisher certificate, and macOS builds are not notarized. Releases from 1.4.0 on have checksums and a build attestation, which shows that a file was built by this repository's release workflow; you check them yourself ([how](README.md#verify-a-download)), and the app does not. Updates on Windows and Linux are checked against the checksum in the release, not against a signature, so they are as trustworthy as this GitHub repository.
- **Repositories you chose to trust.** Hooks, merge drivers and signing programs run as you, as with Git on the command line, and are not in the question above. Repositories already on your list are not checked again.
- **Tokens without a system key store,** mostly on Linux: they are stored encoded, not encrypted. The Accounts dialog marks them.
- **Your own computer.** Programs that run as you can read the app's files, your repositories and Git's credentials, and the environment of a running Git with the secret of its sign-in channel.
- **Git, SSH and credential helpers.** They are the ones installed on your computer; keep them up to date, and report their bugs to their projects.
