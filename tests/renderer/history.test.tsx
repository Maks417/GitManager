import { describe, expect, it } from 'vitest'
import type { HistoryPage } from '@shared/ipc'
import { deferred } from './helpers/fake-api'
import { commit, commits, historyPage, repository, sha, snapshot } from './helpers/fixtures'
import { renderApp, settle, type RenderedApp } from './helpers/render-app'

const alpha = repository('alpha')
const beta = repository('beta')

const subjects = (app: RenderedApp): string[] => app.now.history.commits.map((item) => item.subject)
const lastQuery = (app: RenderedApp) => app.api.history.load.mock.lastCall?.[0]

describe('the first page and paging', () => {
  it('loads the first page and selects its first commit', async () => {
    const app = await renderApp({ overrides: { history: { load: async () => historyPage(commits(3, 1)) } } })

    expect(app.api.history.load).toHaveBeenCalledTimes(1)
    expect(lastQuery(app)).toMatchObject({ repoPath: alpha.path, limit: 200, search: undefined, skip: undefined })
    expect(subjects(app)).toEqual(['Commit 3', 'Commit 2', 'Commit 1'])
    expect(app.now.history.graphBySha.size).toBe(3)
    expect(app.now.selection.selection).toEqual({ kind: 'commit', sha: sha(3) })
    expect(app.now.app.busy).toBe(false)
  })

  it('appends the next page after what is loaded, without repeating commits', async () => {
    const app = await renderApp({
      overrides: { history: { load: async () => historyPage(commits(6, 4), { nextCursor: '3' }) } }
    })
    // A commit made meanwhile shifted the offset, so the page starts with one already shown.
    app.api.history.load.mockResolvedValueOnce(historyPage(commits(4, 2), { nextCursor: null, headSha: sha(6) }))
    await app.run(({ history }) => history.loadMoreHistory())

    expect(lastQuery(app)).toMatchObject({ skip: 3 })
    expect(subjects(app)).toEqual(['Commit 6', 'Commit 5', 'Commit 4', 'Commit 3', 'Commit 2'])
    expect(app.now.history.graphBySha.size).toBe(5)

    app.api.history.load.mockClear()
    await app.run(({ history }) => history.loadMoreHistory())
    expect(app.api.history.load).not.toHaveBeenCalled()
  })

  it('drops a page that a refresh overtook: its offset is for another list', async () => {
    const app = await renderApp({
      overrides: { history: { load: async () => historyPage(commits(6, 4), { nextCursor: '3' }) } }
    })
    const page = deferred<HistoryPage>()
    app.api.history.load.mockReturnValueOnce(page.promise)
    await app.run(({ history }) => history.loadMoreHistory())
    expect(app.now.history.historyLoadingMore).toBe(true)

    app.api.history.load.mockResolvedValueOnce(historyPage(commits(7, 5), { nextCursor: '3' }))
    await app.run(({ history }) => history.refreshHistoryTip(alpha))
    page.resolve(historyPage(commits(3, 1)))
    await settle()

    expect(subjects(app)).toEqual(['Commit 7', 'Commit 6', 'Commit 5', 'Commit 4'])
    expect(app.now.history.historyLoadingMore).toBe(false)
  })
})

describe('search', () => {
  it('applies on submit, pages with the applied text, and clearing goes back to all commits', async () => {
    const app = await renderApp()
    await app.run(({ history }) => history.setSearch('fix'))
    expect(app.api.history.load).toHaveBeenCalledTimes(1)

    app.api.history.load.mockResolvedValueOnce(historyPage([commit(9)], { nextCursor: '1' }))
    await app.run(({ history }) => history.submitSearch())
    expect(lastQuery(app)).toMatchObject({ search: 'fix' })
    expect(app.now.history.appliedSearch).toBe('fix')

    // Text typed since then is not part of the list shown.
    await app.run(({ history }) => history.setSearch('fix typo'))
    app.api.history.load.mockResolvedValueOnce(historyPage([commit(5)], { nextCursor: '2' }))
    await app.run(({ history }) => history.loadMoreHistory())
    expect(lastQuery(app)).toMatchObject({ search: 'fix', skip: 1 })
    expect(subjects(app)).toEqual(['Commit 9', 'Commit 5'])

    await app.run(({ history }) => history.clearSearch())
    expect(lastQuery(app)).toMatchObject({ search: undefined, skip: undefined })
    expect(app.now.history.search).toBe('')
    expect(app.now.history.appliedSearch).toBe('')
    expect(subjects(app)).toEqual(['Commit 1'])
  })

  it('clearing text that was never submitted loads nothing', async () => {
    const app = await renderApp()
    await app.run(({ history }) => history.setSearch('fix'))
    await app.run(({ history }) => history.clearSearch())
    expect(app.now.history.search).toBe('')
    expect(app.api.history.load).toHaveBeenCalledTimes(1)
  })

  it('shows the newer search when the older answer arrives last', async () => {
    const app = await renderApp()
    const older = deferred<HistoryPage>()
    app.api.history.load.mockReturnValueOnce(older.promise)
    await app.run(({ history }) => history.submitSearch('old'))
    app.api.history.load.mockResolvedValueOnce(historyPage([commit(8)]))
    await app.run(({ history }) => history.submitSearch('new'))
    older.resolve(historyPage([commit(7)]))
    await settle()

    expect(subjects(app)).toEqual(['Commit 8'])
    expect(app.now.history.appliedSearch).toBe('new')
    expect(app.now.app.busy).toBe(false)
  })

  it('that fails keeps the list, reports the error under its source, and a later one ends it', async () => {
    const app = await renderApp()
    app.api.history.load.mockRejectedValueOnce(new Error('bad pattern'))
    await app.run(({ history }) => history.submitSearch('['))

    expect(subjects(app)).toEqual(['Commit 1'])
    expect(app.now.history.appliedSearch).toBe('')
    expect(app.now.app.errors).toMatchObject([{ message: 'bad pattern', sources: [`history\0${alpha.path}\0`] }])
    expect(app.now.app.busy).toBe(false)

    await app.run(({ history }) => history.submitSearch('fix'))
    expect(app.now.app.errors).toEqual([])
  })
})

describe('switching repository', () => {
  it('never shows the history of the repository that was left', async () => {
    const slow = deferred<HistoryPage>()
    const app = await renderApp({
      repos: [alpha, beta],
      overrides: {
        history: {
          load: ({ repoPath }) =>
            repoPath === alpha.path ? slow.promise : Promise.resolve(historyPage([commit(20)]))
        }
      }
    })
    await app.run(({ git }) => git.selectRepo(beta))
    slow.resolve(historyPage([commit(10)]))
    await settle()

    expect(subjects(app)).toEqual(['Commit 20'])
    expect(app.now.selection.selectedSha).toBe(sha(20))
  })

  it('and back while everything still loads shows the first one, from its newest load', async () => {
    const first = deferred<HistoryPage>()
    const other = deferred<HistoryPage>()
    const app = await renderApp({ repos: [alpha, beta], overrides: { history: { load: () => first.promise } } })
    app.api.history.load.mockReturnValueOnce(other.promise)
    await app.run(({ git }) => git.selectRepo(beta))
    app.api.history.load.mockResolvedValueOnce(historyPage([commit(11)]))
    await app.run(({ git }) => git.selectRepo(alpha))
    first.resolve(historyPage([commit(10)]))
    other.resolve(historyPage([commit(20)]))
    await settle()

    expect(app.now.session.activeRepo).toEqual(alpha)
    expect(subjects(app)).toEqual(['Commit 11'])
  })
})

describe('after refs changed', () => {
  it('puts a new commit on top and keeps the loaded depth and the selection', async () => {
    const app = await renderApp({
      overrides: { history: { load: async () => historyPage(commits(6, 4), { nextCursor: '3' }) } }
    })
    app.api.history.load.mockResolvedValueOnce(historyPage(commits(3, 1), { headSha: sha(6) }))
    await app.run(({ history }) => history.loadMoreHistory())
    await app.run(({ tree }) => tree.selectCommit(sha(2)))

    app.api.repo.refresh.mockResolvedValueOnce(snapshot({ historyFingerprint: 'refs-2' }))
    app.api.history.load.mockResolvedValueOnce(historyPage(commits(7, 5), { nextCursor: '3' }))
    await app.run(({ session }) => session.afterGitMutation())

    expect(subjects(app)).toEqual([7, 6, 5, 4, 3, 2, 1].map((n) => `Commit ${n}`))
    expect(app.now.history.headSha).toBe(sha(7))
    expect(app.now.selection.selectedSha).toBe(sha(2))
  })

  it('leaves history alone when a Git action moved no ref', async () => {
    const app = await renderApp()
    await app.run(({ session }) => session.afterGitMutation())
    app.api.history.load.mockClear()
    await app.run(({ session }) => session.afterGitMutation())
    expect(app.api.history.load).not.toHaveBeenCalled()
  })

  it('replaces rewritten history and selects its first commit', async () => {
    const app = await renderApp({ overrides: { history: { load: async () => historyPage(commits(3, 1)) } } })
    const amended = commit(33, { parents: [sha(2)] })
    app.api.history.load.mockResolvedValueOnce(historyPage([amended, ...commits(2, 1)]))
    await app.run(({ history }) => history.refreshHistoryTip(alpha))

    expect(subjects(app)).toEqual(['Commit 33', 'Commit 2', 'Commit 1'])
    expect(app.now.selection.selectedSha).toBe(sha(33))
  })

  it('reports a failed refresh apart from the user’s own loads, and the next one ends it', async () => {
    const app = await renderApp()
    app.api.history.load.mockRejectedValueOnce(new Error('packed-refs is locked'))
    await app.run(({ history }) => history.refreshHistoryTip(alpha))
    expect(app.now.app.errors).toMatchObject([
      { message: 'packed-refs is locked', sources: [`history-refresh\0${alpha.path}\0`] }
    ])
    expect(subjects(app)).toEqual(['Commit 1'])

    await app.run(({ history }) => history.refreshHistoryTip(alpha))
    expect(app.now.app.errors).toEqual([])
  })

  it('with the “Current branch” filter loads the branch that was checked out, once', async () => {
    const app = await renderApp({ prefs: { historyFilter: 'current' } })
    expect(lastQuery(app)).toMatchObject({ branch: 'main' })
    app.api.repo.refresh.mockResolvedValueOnce(
      snapshot({ repository: { ...alpha, currentBranch: 'feature' }, historyFingerprint: 'refs-2' })
    )
    app.api.history.load.mockClear()
    // Still running when the new branch renders, which must not start a second load of the same list.
    const page = deferred<HistoryPage>()
    app.api.history.load.mockReturnValue(page.promise)
    await app.run(({ session }) => session.afterGitMutation({ history: 'full' }))
    expect(app.api.history.load.mock.calls.map(([query]) => query.branch)).toEqual(['feature'])

    page.resolve(historyPage([commit(12)]))
    await settle()
    expect(subjects(app)).toEqual(['Commit 12'])
  })
})

describe('jumping to a commit', () => {
  it('loads down to it, or leaves the list and says so when it cannot be reached', async () => {
    const app = await renderApp()
    app.api.history.load.mockResolvedValueOnce(historyPage([commit(99)], { revealed: false }))
    await app.run(({ history }) => history.revealCommit(sha(50)))
    expect(lastQuery(app)).toMatchObject({ revealSha: sha(50) })
    expect(subjects(app)).toEqual(['Commit 1'])
    expect(app.now.app.errors).toHaveLength(1)

    app.api.history.load.mockResolvedValueOnce(historyPage(commits(52, 49), { revealed: true }))
    await app.run(({ history }) => history.revealCommit(sha(50)))
    expect(app.now.history.commits).toHaveLength(4)
    expect(app.now.selection.selectedSha).toBe(sha(50))
    expect(app.now.history.revealRequest?.sha).toBe(sha(50))
  })
})
