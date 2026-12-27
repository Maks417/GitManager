import { afterEach, describe, expect, it } from 'vitest'
import type { RepoSessionSnapshot, RepoWatchEvent } from '@shared/ipc'
import { deferred } from './helpers/fake-api'
import { branch, changed, repository, snapshot } from './helpers/fixtures'
import { renderApp, settle } from './helpers/render-app'

const alpha = repository('alpha')
const beta = repository('beta')

const worktreeEvent = (path: string, repoPath = alpha.path): RepoWatchEvent => ({
  repoPath,
  kind: 'worktree',
  paths: [path]
})
const gitEvent: RepoWatchEvent = { repoPath: alpha.path, kind: 'git-meta' }

function setHidden(hidden: boolean): void {
  Object.defineProperty(document, 'hidden', { configurable: true, value: hidden })
  document.dispatchEvent(new Event('visibilitychange'))
}

describe('starting', () => {
  it('opens the first repository and applies its branches, status and identity', async () => {
    const app = await renderApp({
      repos: [alpha, beta],
      overrides: { repo: { refresh: async () => snapshot({ status: [changed('a.txt')] }) } }
    })

    expect(app.now.session.startupStatus).toBe('ready')
    expect(app.now.session.activeRepo).toEqual(alpha)
    expect(app.now.session.currentBranch?.name).toBe('main')
    expect(app.now.session.identity?.name).toBe('Test User')
    expect(app.now.status.map((entry) => entry.path)).toEqual(['a.txt'])
    expect(app.api.repo.refresh).toHaveBeenCalledTimes(1)
    expect(app.api.repo.refresh).toHaveBeenCalledWith({
      repoPath: alpha.path,
      scope: 'meta',
      persistRepository: true,
      baseRepository: alpha
    })
  })

  it('shows why it failed, and Retry opens the repositories and takes the error away', async () => {
    let broken = true
    const app = await renderApp({
      overrides: {
        providers: {
          listAccounts: async () => {
            if (broken) throw new Error('accounts.json is locked')
            return []
          }
        }
      }
    })
    expect(app.now.session.startupStatus).toBe('failed')
    expect(app.now.app.errors).toMatchObject([{ message: 'accounts.json is locked', sources: ['app:startup'] }])
    expect(app.now.session.activeRepo).toBeNull()

    broken = false
    await app.run(({ session }) => session.retryStartup())
    expect(app.now.session.startupStatus).toBe('ready')
    expect(app.now.session.activeRepo?.id).toBe('alpha')
    expect(app.now.app.errors).toEqual([])
  })

  it('without Git lists the repositories but opens none, until Git is found', async () => {
    let available = false
    const app = await renderApp({
      overrides: {
        git: {
          probe: async () =>
            available
              ? { available, version: '2.50.0', message: null }
              : { available, version: null, message: 'Git was not found' }
        }
      }
    })
    expect(app.now.session.gitMissing).toBe(true)
    expect(app.now.session.repos).toHaveLength(1)
    expect(app.now.session.activeRepo).toBeNull()
    expect(app.api.repo.refresh).not.toHaveBeenCalled()
    expect(app.now.app.errors).toMatchObject([{ message: 'Git was not found' }])

    available = true
    await app.run(({ session }) => session.checkGit())
    expect(app.now.session.gitMissing).toBe(false)
    expect(app.now.session.activeRepo?.id).toBe('alpha')
  })

  it('takes the inspected list for the other repositories, not for the open one', async () => {
    const app = await renderApp({ repos: [alpha, beta] })
    await app.emit((events) =>
      events.listRefreshed([
        { ...alpha, currentBranch: 'stale' },
        { ...beta, currentBranch: 'develop' }
      ])
    )
    expect(app.now.session.repos.map((repo) => repo.currentBranch)).toEqual(['main', 'develop'])
  })
})

describe('refreshes that overlap', () => {
  it('drops the answer for a repository that is no longer open', async () => {
    const slow = deferred<RepoSessionSnapshot>()
    const app = await renderApp({
      repos: [alpha, beta],
      overrides: {
        repo: {
          refresh: ({ repoPath }) =>
            repoPath === alpha.path
              ? slow.promise
              : Promise.resolve(snapshot({ branches: [branch('beta-branch', { current: true })], repository: beta }))
        }
      }
    })
    await app.run(({ git }) => git.selectRepo(beta))
    slow.resolve(snapshot({ status: [changed('alpha.txt')], branches: [branch('alpha-branch')], repository: alpha }))
    await settle()

    expect(app.now.session.activeRepo).toEqual(beta)
    expect(app.now.session.branches.map((item) => item.name)).toEqual(['beta-branch'])
    expect(app.now.status).toEqual([])
  })

  it('keeps the newest answer when an older one arrives last', async () => {
    const app = await renderApp()
    const older = deferred<RepoSessionSnapshot>()
    const newer = deferred<RepoSessionSnapshot>()
    app.api.repo.refresh.mockReturnValueOnce(older.promise).mockReturnValueOnce(newer.promise)
    await app.run(({ session }) => void session.refreshRepoMeta(alpha))
    await app.run(({ session }) => void session.refreshRepoMeta(alpha))

    newer.resolve(snapshot({ status: [], branches: [branch('after', { current: true })] }))
    await settle()
    older.resolve(snapshot({ status: [changed('gone.txt')], branches: [branch('before', { current: true })] }))
    await settle()

    expect(app.now.session.currentBranch?.name).toBe('after')
    expect(app.now.status).toEqual([])
  })

  it('does not put back the status from before a Git action', async () => {
    const app = await renderApp()
    const older = deferred<RepoSessionSnapshot>()
    app.api.repo.refresh.mockReturnValueOnce(older.promise)
    await app.emit((events) => events.changed(worktreeEvent('a.txt')))
    app.api.repo.refresh.mockResolvedValueOnce(snapshot({ status: [changed('a.txt', 'staged')] }))
    await app.run(({ session }) => session.afterGitMutation())
    older.resolve({ status: [changed('a.txt')] })
    await settle()
    expect(app.now.status).toEqual([changed('a.txt', 'staged')])
  })
})

describe('the file watcher', () => {
  afterEach(() => setHidden(false))

  it('refreshes only the status after a work-tree change, and says which files changed', async () => {
    const app = await renderApp()
    app.api.repo.refresh.mockClear()
    app.api.history.load.mockClear()
    app.api.repo.refresh.mockResolvedValueOnce({ status: [changed('a.txt')] })
    await app.emit((events) => events.changed(worktreeEvent('a.txt')))

    expect(app.api.repo.refresh.mock.calls.map(([request]) => request.scope)).toEqual(['status'])
    expect(app.now.status.map((entry) => entry.path)).toEqual(['a.txt'])
    expect(app.now.statusChange.paths).toEqual(['a.txt'])
    // A status answer has no branches: the ones shown stay.
    expect(app.now.session.currentBranch?.name).toBe('main')
    expect(app.api.history.load).not.toHaveBeenCalled()
  })

  it('reloads history after a change in .git only when HEAD or refs moved', async () => {
    const app = await renderApp()
    // The first event finds out where the refs are.
    await app.emit((events) => events.changed(gitEvent))
    app.api.history.load.mockClear()

    await app.emit((events) => events.changed(gitEvent))
    expect(app.api.history.load).not.toHaveBeenCalled()

    app.api.repo.refresh.mockResolvedValueOnce(snapshot({ historyFingerprint: 'refs-2' }))
    await app.emit((events) => events.changed(gitEvent))
    expect(app.api.history.load).toHaveBeenCalledTimes(1)
  })

  it('answers a burst of events with one more refresh, wide enough for all of them', async () => {
    const app = await renderApp()
    app.api.repo.refresh.mockClear()
    const running = deferred<RepoSessionSnapshot>()
    app.api.repo.refresh.mockReturnValueOnce(running.promise)
    await app.emit((events) => {
      events.changed(worktreeEvent('a.txt'))
      events.changed(worktreeEvent('b.txt'))
      events.changed(gitEvent)
      events.changed(worktreeEvent('c.txt'))
    })
    expect(app.api.repo.refresh).toHaveBeenCalledTimes(1)

    running.resolve({ status: [] })
    await settle()
    expect(app.api.repo.refresh.mock.calls.map(([request]) => request.scope)).toEqual(['status', 'meta'])
  })

  it('ignores events of another repository', async () => {
    const app = await renderApp({ repos: [alpha, beta] })
    app.api.repo.refresh.mockClear()
    await app.emit((events) => events.changed(worktreeEvent('a.txt', beta.path)))
    expect(app.api.repo.refresh).not.toHaveBeenCalled()
  })

  it('waits while the window is hidden, then catches up once', async () => {
    const app = await renderApp()
    app.api.repo.refresh.mockClear()
    setHidden(true)
    await app.emit((events) => events.changed(worktreeEvent('a.txt')))
    await app.emit((events) => events.changed(gitEvent))
    expect(app.api.repo.refresh).not.toHaveBeenCalled()

    setHidden(false)
    await settle()
    expect(app.api.repo.refresh.mock.calls.map(([request]) => request.scope)).toEqual(['meta'])
  })

  it('reports a failed refresh under its own source, and the next good one ends it', async () => {
    const app = await renderApp()
    app.api.repo.refresh.mockRejectedValueOnce(new Error('index file corrupt'))
    await app.emit((events) => events.changed(worktreeEvent('a.txt')))
    expect(app.now.app.errors).toMatchObject([
      { message: 'index file corrupt', sources: [`refresh\0${alpha.path}\0`] }
    ])

    await app.emit((events) => events.changed(worktreeEvent('a.txt')))
    expect(app.now.app.errors).toEqual([])
  })

  it('follows the open repository, and watches nothing when live status is off', async () => {
    const app = await renderApp({ repos: [alpha, beta] })
    expect(app.api.repo.watch).toHaveBeenLastCalledWith(alpha.path)
    await app.run(({ git }) => git.selectRepo(beta))
    expect(app.api.repo.watch).toHaveBeenLastCalledWith(beta.path)

    const off = await renderApp({ prefs: { liveStatusWatch: false } })
    await off.emit((events) => events.changed(worktreeEvent('a.txt')))
    expect(off.api.repo.refresh.mock.calls.map(([request]) => request.scope)).toEqual(['meta'])
    expect(off.api.repo.unwatch).toHaveBeenCalled()
  })
})

describe('conflicts', () => {
  it('open the merge editor when they appear, not on every refresh while they last', async () => {
    const app = await renderApp()
    const conflicted: RepoSessionSnapshot = { status: [changed('a.txt', 'conflicted')] }
    const refreshWith = async (answer: RepoSessionSnapshot): Promise<void> => {
      app.api.repo.refresh.mockResolvedValueOnce(answer)
      await app.emit((events) => events.changed(worktreeEvent('a.txt')))
    }
    await refreshWith(conflicted)
    expect(app.now.dialogs.mergeEditor).toBe(true)

    await app.run(({ dialogs }) => dialogs.closeDialog('mergeEditor'))
    await refreshWith(conflicted)
    expect(app.now.dialogs.mergeEditor).toBe(false)

    await refreshWith({ status: [] })
    await refreshWith(conflicted)
    expect(app.now.dialogs.mergeEditor).toBe(true)
  })
})

describe('removing a repository', () => {
  it('opens the next one when the open one is removed', async () => {
    const app = await renderApp({ repos: [alpha, beta] })
    await app.run(({ git }) => git.requestRemoveRepo(alpha))
    await app.run(({ session }) => session.removeRepoFromList(alpha, { deleteFiles: true }))

    expect(app.api.repo.remove).toHaveBeenCalledWith('alpha', { deleteFiles: true })
    expect(app.now.session.repos).toEqual([beta])
    expect(app.now.session.activeRepo).toEqual(beta)
    expect(app.now.session.repoPendingRemove).toBeNull()
  })

  it('keeps the dialog open with the error when it fails, and the banner empty', async () => {
    const app = await renderApp({ repos: [alpha, beta] })
    app.api.repo.remove.mockRejectedValueOnce(new Error('The folder is in use'))
    await app.run(({ git }) => git.requestRemoveRepo(alpha))
    await app.run(({ session }) => session.removeRepoFromList(alpha))

    expect(app.now.session.repoRemoveError).toBe('The folder is in use')
    expect(app.now.session.repoPendingRemove).toEqual(alpha)
    expect(app.now.session.repoRemoveBusy).toBe(false)
    expect(app.now.session.activeRepo).toEqual(alpha)
    expect(app.now.app.errors).toEqual([])
  })
})
