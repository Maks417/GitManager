# Testing

Three suites, each for what the one before cannot see.

| Suite | Runs | Covers |
|---|---|---|
| `npm test`, project `node` | `tests/*.test.ts` in Node | Pure logic, and Git operations against real fixture repositories |
| `npm test`, project `renderer` | `tests/renderer/**/*.test.tsx` in happy-dom | The renderer's providers and hooks over a fake preload API |
| `npm run test:e2e` | `tests/e2e/**/*.e2e.ts` | The built app, started in Electron with a real repository |

Useful calls:

```sh
npx vitest run --project renderer              # only the hook tests
npx vitest run tests/latest-gate.test.ts       # one file
npx electron-vite build && npm run test:e2e    # the smoke suite tests what is in out/
npm run test:e2e -- -t "stashes"               # one smoke check
```

## Hook tests

`renderApp()` (`tests/renderer/helpers/render-app.tsx`) mounts the app's own `AppProviders` over a fake
`window.gitManager` and waits until the first repository is loaded. Pass a pane as its second argument to click in it.

```tsx
const app = await renderApp({ repos: [alpha, beta], overrides: { history: { load: async () => historyPage(commits(3, 1)) } } })
app.api.history.load.mockRejectedValueOnce(new Error('bad pattern'))
await app.run(({ history }) => history.submitSearch('['))
expect(app.now.app.errors).toMatchObject([{ message: 'bad pattern' }])
```

- `app.now` is what the hooks return after the latest render; `app.run` calls into them; `app.emit` sends events of the
  main process (`events.changed(…)` for the file watcher).
- Every method of `app.api` is a Vitest mock with a default answer (`helpers/fake-api.ts`). The defaults are typed as
  the whole `GitManagerApi`, so a change of the API fails the type check until the fake follows.
- To test a race, answer with `deferred()` and resolve in the order you need.
- Timers are fake. `settle(ms)` lets answers arrive and time pass; a debounce ends only when a test asks for it.
- Monaco is replaced by nothing (`helpers/setup.ts`): it needs real layout. Test editors in the smoke suite.

Write one for state that depends on order: overlapping requests, a switch of repository, an error and its retry.
A rule that can be a function of its inputs belongs in `src/renderer/src/logic` with a plain test instead.

## Smoke suite

Each check starts the app with `launchApp({ repos })` (`tests/e2e/helpers/launch.ts`) and gets a Playwright `page`.
`playwright-core` drives the Electron from `node_modules`; no browser is downloaded.

- **Profile.** Every start gets a temporary `--user-data-dir` with seeded preferences (file watcher and update check
  off) and repository list. `helpers/before-app.cjs` stops Electron before the app loads if that is not the profile in use.
- **Git.** The app inherits the environment of `tests/setup/git-env.ts`: no global or system configuration. The
  identity comes from the fixture repository.
- **Cleaning up.** After each test the app is closed, or killed if it does not quit, and its folders are removed.
- **Failures.** A screenshot goes to `test-results/e2e/`.

When you add a check:

- Follow a path a user takes, and check the result in the repository too, not only on screen.
- Find elements by role and name; use a class only where there is none.
- Wait for something to show (`locator.waitFor()`, `expect.poll()`), never for a time. `launchApp` returns once
  the history is loaded; after a Git action, `idle(page)` waits until the app takes the next one.
- Use `menu(MenuChannels.…)` for menu commands instead of keys, which differ per system.
- Look for single words in a diff: Monaco splits lines into pieces and uses non-breaking spaces.

On Linux without a display, run it under `xvfb-run --auto-servernum`.
