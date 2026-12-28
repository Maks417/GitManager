import { fireEvent, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { BackgroundFetchState } from '@shared/ipc'
import { SIGN_IN_NEEDED } from '@shared/credentials'
import { AppToolbar } from '@renderer/src/shell/AppToolbar'
import { PreferencesModal } from '@renderer/src/features/preferences/PreferencesModal'
import { StickyNotices } from '@renderer/src/shell/StickyNotices'
import { commits, historyPage, repository, sha, snapshot } from './helpers/fixtures'
import { renderApp, type RenderedApp } from './helpers/render-app'

const state = (partial: Partial<BackgroundFetchState> = {}): BackgroundFetchState => ({
  repoPath: '/repos/alpha', running: false, lastFetchedAt: null, problem: null, updates: 0, ...partial
})
const sync = (): HTMLElement => screen.getByRole('button', { name: /^Sync/ })
const send = (app: RenderedApp, next: BackgroundFetchState | null): Promise<void> =>
  app.emit((events) => events.backgroundFetch(next))

describe('the background fetch in the window', () => {
  it('names the open repository, and shows a running fetch only on the Sync button', async () => {
    const app = await renderApp({ repos: [repository('alpha'), repository('beta')] }, <AppToolbar />)
    expect(app.api.git.backgroundFetch.mock.calls).toEqual([[null], ['/repos/alpha']])

    await send(app, state({ running: true }))
    expect(sync().querySelector('.spin')).not.toBeNull()
    expect((sync() as HTMLButtonElement).disabled).toBe(false)
    expect(app.now.app).toMatchObject({ busy: false })
    expect(app.api.repo.refresh).toHaveBeenCalledTimes(1)

    await send(app, state({ lastFetchedAt: Date.now() }))
    expect(sync().querySelector('.spin')).toBeNull()
    await app.run(() => fireEvent.click(sync()))
    expect(screen.getByText(/^Last fetched at /)).toBeTruthy()

    // Another repository's state is not this one's.
    await send(app, state({ repoPath: '/repos/beta', running: true }))
    expect(sync().querySelector('.spin')).toBeNull()
  })

  it('reads the refs again when something came, without looking busy or moving the selection', async () => {
    const app = await renderApp({ overrides: { history: { load: async () => historyPage(commits(3, 1)) } } })
    await app.run(({ selection }) => selection.setSelection({ kind: 'commit', sha: sha(2) }))
    app.api.history.load.mockResolvedValue(historyPage(commits(4, 1)))
    app.api.repo.refresh.mockResolvedValue(snapshot({ historyFingerprint: 'refs-2' }))
    const before = app.api.repo.refresh.mock.calls.length
    await send(app, state({ running: true }))
    await send(app, state({ updates: 1 }))
    await send(app, state({ updates: 1 }))
    expect(app.api.repo.refresh.mock.calls.length).toBe(before + 1)
    expect(app.now.history.commits).toHaveLength(4)
    expect(app.now.selection.selection).toEqual({ kind: 'commit', sha: sha(2) })
    expect(app.now.app.busy).toBe(false)
  })

  it('mentions a failure without an error, and explains a pause once', async () => {
    const app = await renderApp({}, <><AppToolbar /><StickyNotices /></>)
    await send(app, state({ problem: { kind: 'failed', message: 'fatal: no route', at: Date.now() } }))
    await app.run(() => fireEvent.click(sync()))
    expect(screen.getByText(/^Background fetch failed at .* try again/)).toBeTruthy()
    expect(sync().querySelector('.sync-problem')).not.toBeNull()
    expect(app.now.app.notices).toEqual([])

    const paused = state({ problem: { kind: 'sign-in', message: SIGN_IN_NEEDED, at: Date.now() } })
    await send(app, paused)
    expect(app.now.app.notices.map((notice) => notice.message)).toEqual([expect.stringMatching(/paused for alpha.*sign-in/)])
    await app.run(() => fireEvent.click(screen.getByRole('button', { name: 'Dismiss warning' })))
    await send(app, { ...paused })
    expect(app.now.app.notices).toEqual([])
    expect(app.now.app.errors).toEqual([])

    await send(app, state())
    expect(sync().querySelector('.sync-problem')).toBeNull()
  })

  it('is off by default, with an interval that can be picked once it is on', async () => {
    const app = await renderApp({}, <PreferencesModal onClose={vi.fn()} />)
    const box = screen.getByRole<HTMLInputElement>('checkbox', { name: /^Fetch in the background/ })
    const interval = screen.getByRole<HTMLSelectElement>('combobox', { name: 'Fetch every' })
    expect([box.checked, interval.disabled, interval.value]).toEqual([false, true, '15'])
    await app.run(() => fireEvent.click(box))
    expect(interval.disabled).toBe(false)
    await app.run(() => fireEvent.change(interval, { target: { value: '30' } }))
    expect(app.api.prefs.set.mock.lastCall?.[0]).toMatchObject({ backgroundFetchMinutes: 30 })
  })
})
