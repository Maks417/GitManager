# Feature: Auto-updates

## Purpose

Check for and install updates published to GitHub Releases via `electron-updater`, with a status UI in the renderer. Windows (NSIS) and Linux (AppImage, deb) update unsigned; macOS needs a Developer ID–signed build, so the ad-hoc signed macOS builds from CI only report a new version, and the user installs it by hand.

## User flow

1. On startup (if `checkUpdatesOnStart`), packaged builds check for updates.
2. User can open Updates modal to check status, see version/notes/progress, and install when downloaded.
3. On macOS builds without a Developer ID, nothing is downloaded: the dialog says that a version is available and its button opens the releases page.
4. Dev (unpackaged) checks simulate a no-op so the UI can be exercised without publishing.

## Key modules & files

| Piece | File |
|---|---|
| Updater logic | [`src/main/updater.ts`](../../src/main/updater.ts) |
| Updates modal | [`src/renderer/src/features/updates/UpdatesModal.tsx`](../../src/renderer/src/features/updates/UpdatesModal.tsx) |
| About (version + check) | [`src/renderer/src/features/about/AboutModal.tsx`](../../src/renderer/src/features/about/AboutModal.tsx) |
| App / updater IPC | [`src/main/ipc/app-handlers.ts`](../../src/main/ipc/app-handlers.ts) |
| Quit and install wait for Git | [`src/main/quit-guard.ts`](../../src/main/quit-guard.ts) |
| Release packaging | [`.github/workflows/release.yml`](../../.github/workflows/release.yml) |
| Builder config | [`electron-builder.yml`](../../electron-builder.yml) |

## Data touched

- `UpdateStatus` pushed over `updater:on-status`
- Preference `checkUpdatesOnStart`
- Downloaded update artifacts managed by `electron-updater`

## Edge cases & rules

- Requires packaged app + publish config / `GH_TOKEN` for release pipelines.
- Releases are built from `v*` tags that match `package.json`. Each platform uploads to a draft release, and the release is published only after the Windows and macOS jobs succeed, so those clients never see a release without its `latest.yml` / `latest-mac.yml`. Linux is optional (`continue-on-error`): when its job fails, the release is published without Linux files or `latest-linux.yml`.
- `autoDownload` and `autoInstallOnAppQuit` are enabled when checking in packaged mode, except on macOS builds without a Developer ID: Squirrel.Mac refuses their updates, so a download would only end in an error. There `UpdateStatus.releaseUrl` carries the releases page instead (it is `null` everywhere else).
- The build-time constant `__MAC_SIGNED__` ([`electron.vite.config.ts`](../../electron.vite.config.ts)) says whether a macOS build is signed. It is true only when `GIT_MANAGER_MAC_SIGNED=1` is set, which the release workflow does when the `MAC_CSC_LINK` secret is present.
- **Restart & install** first waits for a Git operation that is changing a repository: the installer starts before the app quits. If the install fails, the app stays open and accepts Git actions again.
- Errors surface on `UpdateStatus.error` for the modal banner.

## Diagram

```mermaid
sequenceDiagram
  actor User
  participant UI as UpdatesModal
  participant Main as updater.ts
  participant EU as electron-updater
  participant Rel as GitHub Releases
  User->>UI: Check for updates
  UI->>Main: updater.check
  alt packaged
    Main->>EU: checkForUpdates
    EU->>Rel: query feed
    Rel-->>EU: update info
    EU-->>Main: status events
  else development
    Main-->>UI: no-op status with current version
  end
  Main-->>UI: updater:on-status
  User->>UI: Install
  UI->>Main: updater.install
```
