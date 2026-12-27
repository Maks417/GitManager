# Feature: Auto-updates

## Purpose

Check for and install updates published to GitHub Releases via `electron-updater`, at startup and every few hours while the app stays open, with a status UI in the renderer. Windows (NSIS) and Linux (AppImage, deb) update unsigned; macOS needs a Developer ID–signed build, so the ad-hoc signed macOS builds from CI only report a new version, and the user installs it by hand.

## User flow

1. On startup (if `checkUpdatesOnStart`), packaged builds check for updates 2.5 seconds after launch. A new version downloads in the background and installs when the app quits.
2. While the app stays open, it checks again about every 6 hours, as long as the same preference is on.
3. User can open the Updates dialog (Help → Check for Updates) or About to check now, see the version and progress (and, in Updates, the release notes), and restart to install once it is downloaded.
4. On macOS builds without a Developer ID, nothing is downloaded: the dialog says that a version is available and its button opens the releases page.
5. Dev (unpackaged) checks simulate a no-op so the UI can be exercised without publishing.

## Key modules & files

| Piece | File |
|---|---|
| Updater logic | [`src/main/updater.ts`](../../src/main/updater.ts) |
| When to check again | [`src/main/update-schedule.ts`](../../src/main/update-schedule.ts) |
| Preference changes | [`src/main/ipc/prefs-handlers.ts`](../../src/main/ipc/prefs-handlers.ts) |
| Updates modal | [`src/renderer/src/features/updates/UpdatesModal.tsx`](../../src/renderer/src/features/updates/UpdatesModal.tsx) |
| About (version + check) | [`src/renderer/src/features/about/AboutModal.tsx`](../../src/renderer/src/features/about/AboutModal.tsx) |
| App / updater IPC | [`src/main/ipc/app-handlers.ts`](../../src/main/ipc/app-handlers.ts) |
| Quit and install wait for Git | [`src/main/quit-guard.ts`](../../src/main/quit-guard.ts) |
| Release packaging | [`.github/workflows/release.yml`](../../.github/workflows/release.yml) |
| Builder config | [`electron-builder.yml`](../../electron-builder.yml) |

## Data touched

- `UpdateStatus` pushed over `updater:on-status`
- Preference `checkUpdatesOnStart` ([Preferences → Updates](preferences.md)), for the check at startup and the periodic ones
- Downloaded update artifacts managed by `electron-updater`

## Edge cases & rules

- Only a packaged app checks. The feed is the GitHub repository named under `publish` in `electron-builder.yml`; no token is needed to read it.
- Releases are built from `v*` tags that match `package.json`. When the Windows and macOS jobs have succeeded, a last job uploads the files of all platforms to a draft release and then publishes it, so those clients never see a release without its `latest.yml` / `latest-mac.yml`. Linux is optional (`continue-on-error`): when its job fails, the release is published without Linux files or `latest-linux.yml`.
- `latest-mac.yml` lists the files for Apple silicon and Intel. `electron-updater` picks by `arm64` in the file name, so that part of the name must stay.
- `autoDownload` and `autoInstallOnAppQuit` are enabled when checking in packaged mode, except on macOS builds without a Developer ID: Squirrel.Mac refuses their updates, so a download would only end in an error. There `UpdateStatus.releaseUrl` carries the releases page instead (it is `null` everywhere else).
- The build-time constant `__MAC_SIGNED__` ([`electron.vite.config.ts`](../../electron.vite.config.ts)) says whether a macOS build is signed. It is true only when `GIT_MANAGER_MAC_SIGNED=1` is set, which the release workflow does when the `MAC_CSC_LINK` secret is present.
- **Restart & install** first waits for a Git operation that is changing a repository: the installer starts before the app quits. If the install fails, the app stays open and accepts Git actions again.
- Periodic checks: the next one is due 6 hours, plus or minus up to 30 minutes, after the last check of any kind. A timer compares the clock with that time every 10 minutes, so time asleep counts. A check that is due waits while another check, a download or an install is under way, and none runs once an update is downloaded: the next start looks for a newer one. Turning `checkUpdatesOnStart` off stops the timer at once, turning it on starts it (`setPeriodicChecks`, called whenever preferences are saved).
- Only one check runs at a time: **Check now** during a periodic check waits for that one.
- Errors surface on `UpdateStatus.error` for the banner in the Updates and About dialogs, and go to the log. A failed periodic check only goes to the log, unless the user asked for a check meanwhile. A failed download is always shown, and the next periodic check tries it again.

## Diagram

```mermaid
sequenceDiagram
  actor User
  participant UI as UpdatesModal
  participant Main as updater.ts
  participant EU as electron-updater
  participant Rel as GitHub Releases
  alt user
    User->>UI: Check for updates
    UI->>Main: updater.check
  else startup, then about every 6 hours
    Main->>Main: checkUpdatesOnStart is on
  end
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
