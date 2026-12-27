# Feature: Sign-in for Git

## Purpose

Fetch, pull, push, publish, clone and tag pushes can sign in without a terminal. When Git, or the SSH it starts, needs a user name, password, token or passphrase, the app answers with the token of a [connected account](host-accounts.md) or asks in a dialog.

## User flow

1. Git asks its own credential helpers first, and SSH its agent. If they have the answer, nothing changes.
2. For an HTTPS address whose host is exactly that of a connected account, the app answers with the account's user name and token. No dialog shows. With several accounts on one host the app asks for the user name; entering the name of a connected account uses its token.
3. Otherwise a dialog says what is asked, for which host, and which operation, repository and remote it belongs to. **Enter** continues; **Escape** or **Cancel** stops the operation with "Sign-in was cancelled." Secrets show as dots until **Show** is pressed.
4. For a server SSH does not know, the dialog shows its fingerprint. Only **Trust and connect** accepts it.

The dialog opens over the one that started the work, such as Clone. Several questions queue. Cancelling the operation closes its question, and a question left open for 10 minutes fails the operation. Reading history and diffs goes on meanwhile; changes to the same repository wait.

Nothing entered is stored by the app. To be asked less often, connect an account, set up a credential helper, or load the key into the SSH agent.

## When a stored token is used

All of these must hold, or the user is asked:

- Git itself asks, not SSH. A server can word an SSH question like one of Git's.
- The address in the question is `https://`, can be read in only one way, and has the account's host and port. Git names the host it really talks to, after `insteadOf`, remote changes and redirects.
- Git checks the server's certificate. `http.sslVerify=false` for the host rules a token out, and so does a repository setting of its own for `sslVerify`, `sslCAInfo`, `sslCAPath` or `schannelUseSSLCAInfo`. Git before 2.26 cannot tell where a setting comes from, so no token is used there.
- For the password, the user in the question is that account's.

A token the host refuses (401 or 403) is tried once per operation. Then the dialog says so and asks. A host that answers "not found" for a repository the token may not see is reported as such, without a dialog.

| Host | User name sent with the token | Source |
|---|---|---|
| GitHub | the account's (any works) | [About remote repositories](https://docs.github.com/en/get-started/git-basics/about-remote-repositories) |
| GitLab | the account's (any works) | [Personal access tokens](https://docs.gitlab.com/user/profile/personal_access_tokens/) |
| Bitbucket | `x-bitbucket-api-token-auth` | [Using API tokens](https://support.atlassian.com/bitbucket-cloud/docs/using-api-tokens/) |

The token needs the right to read or write repositories; one made only for listing them is refused.

## How a question reaches the app

Git runs `GIT_ASKPASS`, and SSH `SSH_ASKPASS`, with the question as argument and reads the answer from its output. Both are small shell scripts the app writes to `askpass/` in its data folder.

```mermaid
sequenceDiagram
  participant Git as Git or SSH
  participant Script as askpass script
  participant Worker as Git worker
  participant Main as Main process
  participant UI as Window
  Git->>Script: question
  Script->>Worker: secret, git or ssh, folder, question
  Worker->>Worker: classify, check TLS settings
  Worker->>Main: ask
  alt connected account matches
    Main-->>Worker: user name or token
  else
    Main->>UI: git:on-credential-prompt
    UI-->>Main: git:answer-credential
    Main-->>Worker: answer or cancelled
  end
  Worker-->>Script: answer
  Script-->>Git: answer
```

- **Why scripts:** the packaged app cannot run as Node ([fuses](../releases.md#electron-fuses)), and on Windows Electron prints an empty line, which Git would take for the answer, before any app code runs. Git for Windows brings the shell.
- **Channel:** on macOS and Linux, named pipes in a new folder only the user can open; on Windows, a random port of `127.0.0.1`, because Git's shell there cannot open named pipes. It exists only while the operation runs.
- **Checks:** each operation has a random 256-bit secret, passed only in Git's environment. Requests are limited to 16 KB and 10 seconds, answers to one line.
- **Asking again:** Git gives up after one refusal, so the app runs the command again, up to three times for typed answers.

## Work that must not ask

`runRemoteOperation(sender, kind, request, { interactive: false })` never opens a dialog. Use it for work the user did not start, such as a fetch in the background. Credential helpers, the SSH agent and stored tokens still answer; Git Credential Manager is told not to open a window (`GCM_INTERACTIVE=never`). Anything else fails with `SIGN_IN_NEEDED` from [`credentials.ts`](../../src/shared/credentials.ts), which the caller can recognize and keep quiet about.

## Key modules & files

| Piece | File |
|---|---|
| Dialog, queue | [`src/renderer/src/features/credentials/`](../../src/renderer/src/features/credentials/) |
| Texts of the dialog | [`src/renderer/src/logic/credential-prompt.ts`](../../src/renderer/src/logic/credential-prompt.ts) |
| Who answers, open questions | [`src/main/credential-prompts.ts`](../../src/main/credential-prompts.ts) |
| Which account fits a question | [`src/main/git-sign-in.ts`](../../src/main/git-sign-in.ts) |
| Running and repeating the command | [`src/git-worker/credentials/sign-in.ts`](../../src/git-worker/credentials/sign-in.ts) |
| Reading questions | [`src/git-worker/credentials/classify.ts`](../../src/git-worker/credentials/classify.ts) |
| Certificate settings | [`src/git-worker/credentials/tls-trust.ts`](../../src/git-worker/credentials/tls-trust.ts) |
| Scripts and channel | [`scripts.ts`](../../src/git-worker/credentials/scripts.ts), [`channel.ts`](../../src/git-worker/credentials/channel.ts) |

## Edge cases & rules

- Words of Git, SSH or a server are shown as plain text, without control characters, cut to 1,000 characters. The repository and remote come from the app, never from the question.
- The dialog warns when the host is not one of the repository's remotes, when the address is plain `http`, and when a token was refused or held back.
- Questions and answers are never logged. The dialog sends an answer once and gets no token back.
- With `credential.useHttpPath` the question names a path, so stored tokens are not used.
- Git hands accepted sign-ins, a connected account's token included, to the credential helper you have set up. **Disconnect** does not remove them there.
- On macOS and Linux an `SSH_ASKPASS` of your own, such as `ksshaskpass`, stays in use.
- **Windows' own OpenSSH** (`C:\Windows\System32\OpenSSH`, only used when `core.sshCommand` or `GIT_SSH` says so) cannot start a script. There the key must be in the Windows SSH agent; otherwise the operation fails without a dialog. The SSH that comes with Git works.
- Hooks started by these operations inherit the channel and could ask too. They run as you already.
- Files a partial clone loads later, and Git LFS downloads at checkout, are not covered: they still need a credential helper or agent.
