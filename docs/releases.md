# Preparing a release

The release source of truth is the root [package.json](../package.json). Keep its version and both root version fields in [package-lock.json](../package-lock.json) equal. The optional OAuth broker has its own version and release lifecycle.

## Local preparation

1. Include the intended source changes and update the affected feature docs.
2. Set the app version and write user-facing notes in `docs/releases/<version>.md`. See [1.3.0](releases/1.3.0.md).
3. Run `npm run typecheck`, `npm run lint`, `npm test` and `npm run build`.
4. Run `npm run dist:win`, `npm run dist:mac` or `npm run dist:linux` on the appropriate platform. Output goes into the ignored `release/` directory. These commands do not publish.
5. Inspect the packaged app and smoke-test the changed flows with a disposable profile/repository. Check the displayed version, startup with saved repositories, window-mode restoration, remote publication, comparison, recovery and commit drafts.
6. Commit the release changes, then create the matching annotated tag, for example `git tag -a v1.3.0 -m "Git Manager 1.3.0"`. Confirm it points at the release commit and the working tree is clean.

[electron-builder.yml](../electron-builder.yml) includes only the production `out/main`, `out/preload` and `out/renderer` bundles and app metadata; libraries are bundled into them, so new packages belong in `devDependencies`. Temporary files or test profiles elsewhere in `out/` must stay out of installers. [`scripts/after-pack.cjs`](../scripts/after-pack.cjs) verifies the packaged archive and fails the build on unbundled imports, missing files or missing fuses.

### Electron fuses

`electronFuses` in [electron-builder.yml](../electron-builder.yml) sets switches inside the packaged binary:

| Fuse | Value | Effect |
|---|---|---|
| `runAsNode` | off | `ELECTRON_RUN_AS_NODE` is ignored. Git runs in a `utilityProcess`, which does not need it |
| `enableNodeOptionsEnvironmentVariable` | off | `NODE_OPTIONS` and `NODE_EXTRA_CA_CERTS` are ignored |
| `enableNodeCliInspectArguments` | off | `--inspect` and similar arguments are ignored |
| `onlyLoadAppFromAsar` | on | A folder named `app` next to `app.asar` is not loaded |
| `enableEmbeddedAsarIntegrityValidation` | on | `app.asar` must match the hash in the binary. Windows and macOS only |
| `enableCookieEncryption` | on | Cookies are encrypted with a system key. Do not turn it off again: cookies written meanwhile become unreadable |
| `grantFileProtocolExtraPrivileges` | on | Needed while the renderer loads over `file://` |

electron-builder writes the archive's hash into the binary (Windows) or `Info.plist` (macOS), then runs `after-pack.cjs`, then flips the fuses, then signs. So `after-pack.cjs` must never change `app.asar`, and it can only check the configured fuses, not the flipped ones. To read them from a finished build, run `npx @electron/fuses read --app "release/win-unpacked/Git Manager.exe"`.

## Publication

Pushing the release branch and `v<version>` tag starts [the release workflow](../.github/workflows/release.yml). This publishes a public release once its required jobs succeed; a local commit or tag alone does not publish anything.

Its jobs run one after another:

1. `check-tag` compares the tag with the app version.
2. `build` runs type checking, lint and tests on each platform, then builds. Windows x64/arm64 NSIS installers and macOS arm64/x64 DMG/ZIP builds are required. Linux x64 AppImage/DEB builds are optional. The files are kept as workflow artifacts; nothing is uploaded to a release yet.
3. `attest` waits for every platform, fails if a Windows or macOS file is missing, writes `SHA256SUMS.txt` ([`release-checksums.cjs`](../scripts/release-checksums.cjs)), attests the files listed there and generates the [winget manifest](#winget).
4. `publish` checks the files against `SHA256SUMS.txt`, uploads them to a draft release with the matching notes file (GitHub-generated notes if there is none), and makes it public.

Only `publish` may write to releases, and only `attest` may sign attestations. If a job fails, use **Re-run failed jobs**: a draft left by the first attempt is reused. A release that is already public is never overwritten.

Then check the installers and update feeds on the release page (`latest.yml`, `latest-mac.yml`, and `latest-linux.yml` when Linux succeeded), and [verify a download](../README.md#verify-a-download) with its checksum and attestation. Attestations need no repository setting while the repository is public. They are listed under **Actions → Attestations**.

For a local build, `node scripts/release-checksums.cjs release` writes the checksums of the installers in `release/`.

Signing and notarization secrets are described in the [README](../README.md#package). Without configured signing, the existing unsigned/ad-hoc distribution behavior applies. Cross-platform checks for the new commit run in GitHub Actions after it is pushed; a previous release's green CI is not validation of the new release.

After publication, install or update on each supported platform and verify startup, repository access and the changed flows. Return the release to draft if any required build or update feed is missing, or a smoke test exposes repository corruption, lost edits or unusable startup.

## winget

Each release run generates a [winget](https://learn.microsoft.com/en-us/windows/package-manager/package/manifest) manifest for the Windows installers, as the workflow artifact `winget-manifest`. Nothing is submitted. To generate it again later, put the release's `SHA256SUMS.txt` in `release/`, check out the tag and run `node scripts/winget-manifest.cjs release`, which writes to `release/winget/<identifier>/<version>`.

**Decide first:** the package identifier `Maks417.GitManager` is a proposal. It is `packageIdentifier` in [`winget-manifest.cjs`](../scripts/winget-manifest.cjs), the only place to change it. Users type it in `winget install`, and it is hard to change after the first submission.

To submit a published release by hand:

1. Download `winget-manifest` from the workflow run and unpack it into an empty folder.
2. Run `winget validate --manifest <folder>`.
3. Try it, preferably in Windows Sandbox: `winget settings --enable LocalManifestFiles` (as administrator), then `winget install --manifest <folder>`.
4. In a fork of [microsoft/winget-pkgs](https://github.com/microsoft/winget-pkgs), copy the three files to `manifests/m/Maks417/GitManager/<version>/` (first letter in lower case, then the parts of the identifier) and open a pull request with that one version. The first one asks you to sign Microsoft's contributor agreement.

The manifest offers a per-user and an all-users install for x64 and Arm64. Its schema version is `manifestVersion` in the script; winget-pkgs names the version it wants in its pull request template. If `appId` or `author` changes, `productCode` or `Publisher` in the script must follow, because winget recognizes an installed copy by them; a test checks both.

## Withdrawal and recovery

If a published release has a critical regression, return it to draft to stop offering it through the release feed, investigate, and publish a corrected version with a new tag. Do not move an already published tag. Users already on the affected version can reinstall a previous release; auto-update does not automatically downgrade them.

Keep the user's profile and repositories intact when reinstalling. Recovery refs introduced in 1.2.0 live in each repository, whatever the app version. Versions after 1.3.0 delete those older than 90 days or beyond the newest 300 ([Recovery](features/recovery.md#how-long-backups-are-kept)). Save current edits before attempting a manual Git repair.
