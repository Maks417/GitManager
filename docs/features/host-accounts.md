# Feature: Host accounts

## Purpose

Connect GitHub or GitLab (GitLab.com or a self-managed instance) with a personal access token, or Bitbucket with an Atlassian API token and account email; list remote repositories and feed clone URLs into the clone flow. Git can sign in with the token too, on that host only ([Sign-in for Git](credentials.md)). An optional separate OAuth broker exists for confidential-client flows; the desktop app connects via `providers:save-token`.

## User flow

1. Open **File → Accounts** (or **Connect GitHub / GitLab / Bitbucket** on the welcome screen), choose a provider and paste a token. For a self-managed GitLab, also enter its address (for example `https://gitlab.example.com`); leave it empty for GitLab.com. Bitbucket also needs the Atlassian account email; API calls use HTTP Basic auth with email + API token.
2. Token is validated against the host `/user` API (`<address>/api/v4/user` for GitLab); account metadata is stored; token encrypted at rest.
3. Connecting an account lists its repositories, and so does clicking it under **Connected**; pick one to clone (HTTPS or SSH URL).
4. Disconnect removes the account record (and encrypted token). A credential helper of Git that saved the token after a sign-in keeps its copy.

## Key modules & files

| Piece | File |
|---|---|
| Accounts UI | [`src/renderer/src/features/accounts/AccountsModal.tsx`](../../src/renderer/src/features/accounts/AccountsModal.tsx) |
| Provider REST | [`src/main/providers/index.ts`](../../src/main/providers/index.ts) |
| GitLab address and API | [`src/main/providers/gitlab.ts`](../../src/main/providers/gitlab.ts) |
| Requests, redirects and paging | [`src/main/providers/http.ts`](../../src/main/providers/http.ts) |
| Network access | [`src/main/providers/host-fetch.ts`](../../src/main/providers/host-fetch.ts) |
| Token storage | [`src/main/storage.ts`](../../src/main/storage.ts) |
| IPC | [`src/main/ipc/providers-handlers.ts`](../../src/main/ipc/providers-handlers.ts) (`providers:*`) |
| OAuth broker | [`services/oauth-broker/server.ts`](../../services/oauth-broker/server.ts) |

## Data touched

- `accounts.json` (`ProviderAccount` + `tokenEnc`, `tokenScheme` and, for Bitbucket, the email as `authUser`, unencrypted)
- Host REST APIs (user + repos)
- Clone creates a local `Repository`

## Edge cases & rules

- Desktop IPC exposes `listAccounts`, `saveToken`, `disconnect`, and `listRepos` only — no in-app OAuth code exchange yet (use the optional broker for confidential clients).
- Listed accounts never include plaintext tokens (or the stored Bitbucket email) over IPC.
- A GitLab address may be typed as `gitlab.example.com`, `https://example.com/gitlab/` or with `/api/v4`; it is saved as `https://host[:port][/path]` in `ProviderAccount.baseUrl`. Only `https://` is accepted, because the token goes with every request, and an address with a user name, password, `?` or `#` is refused.
- An account on a self-managed instance gets an id that includes the instance (`gitlab:<host>:<user id>`), so equal user ids on different instances stay separate accounts. GitLab.com accounts keep `gitlab:<user id>` and have no `baseUrl`. The Connected list shows the instance for self-managed accounts.
- Repository lists follow pagination up to 10 pages (1,000 repositories); each host request times out after 20 seconds. Paging links (the `Link` header, Bitbucket's `next`) are followed only while they stay on the API's origin (scheme, host and port), so a token is never sent to another host.
- Requests use the system's proxy settings (including PAC files) and certificate store, through Electron's `net.request`. A self-managed GitLab behind a company proxy, or with a certificate from an internal authority that the system trusts, needs no setting in the app. Git has its own proxy and certificate settings.
- Redirects are followed only on the same origin, up to 5 per request and within the same 20 seconds. Any other redirect fails with "<host> redirected the request to another site; the token was not sent there." If an instance has moved, reconnect it with its new address.
- Responses are checked for the fields the app uses. A web page instead of JSON (typically a sign-in page in front of the host) or a missing field is reported with the host's name.
- Clone, fetch and push need a token that may read or write repositories, which listing alone does not (`read_repository` and `write_repository` on GitLab, for example). A refused token leads to the sign-in dialog.
- Bitbucket accounts saved without an email (app-password era) must be reconnected.
- Without OS encryption (`safeStorage` unavailable, or the Linux `basic_text` backend), tokens are stored base64-encoded and the account is marked "token stored without OS encryption" in the Accounts dialog.
- Broker does not store long-lived user tokens; it only exchanges codes.

## Diagram

```mermaid
sequenceDiagram
  actor User
  participant UI as AccountsModal
  participant Main as Main IPC
  participant Prov as providers
  participant Host as Host API
  User->>UI: saveToken
  UI->>Main: providers.saveToken
  Main->>Prov: connectWithToken
  Prov->>Host: GET /user
  Host-->>Prov: profile
  Main->>Main: storeAccountToken
  Main-->>UI: ProviderAccount
  User->>UI: list repos
  UI->>Main: providers.listRepos
  Main->>Prov: listRemoteRepos
  Prov->>Host: list repos
  Host-->>UI: RemoteRepo[]
```
