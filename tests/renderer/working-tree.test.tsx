import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import type { AppPreferences, DiffResult, RemoteOpResult, RepoSessionSnapshot, StashEntry, StatusEntry } from '@shared/ipc'
import { WorkingTreeDetailPane } from '@renderer/src/features/changes/WorkingTreeDetailPane'
import { WholeFileSummary } from '@renderer/src/features/diff/WholeFileSummary'
import { useSession } from '@renderer/src/state/RepoSessionProvider'
import { deferred } from './helpers/fake-api'
import { branch, changed, commits, diffOf, historyPage, repository, sha, snapshot } from './helpers/fixtures'
import { renderApp, settle, type RenderedApp } from './helpers/render-app'

const alpha = repository('alpha')
const beta = repository('beta')

/** The Changes pane, mounted only with a repository, as in WorkspaceShell. */
function Pane(): React.JSX.Element | null {
  const { activeRepo } = useSession()
  return activeRepo ? <WorkingTreeDetailPane key={activeRepo.path} /> : null
}

/** The app in the Changes view. `setStatus` is what Git answers from then on. */
async function openChanges(
  initial: StatusEntry[],
  prefs: Partial<AppPreferences> = {}
): Promise<{ app: RenderedApp; setStatus: (next: StatusEntry[]) => void }> {
  let status = initial
  const app = await renderApp(
    { repos: [alpha, beta], prefs, overrides: { repo: { refresh: async () => snapshot({ status }) } } },
    <Pane />
  )
  await app.run(({ tree }) => tree.selectWorkingCopy())
  return {
    app,
    setStatus: (next) => {
      status = next
    }
  }
}

async function click(element: HTMLElement): Promise<void> {
  act(() => void fireEvent.click(element))
  await settle()
}

const button = (name: string | RegExp): HTMLElement => screen.getByRole('button', { name })
const saveOf = (path: string) => ({ repoPath: alpha.path, kind: 'worktree' as const, paths: [path] })

describe('staging', () => {
  it('stages the focused file, then focuses the next one', async () => {
    const { app, setStatus } = await openChanges([changed('a.txt'), changed('b.txt'), changed('c.txt')])
    await app.run(({ selection }) => selection.setFocusedStatusPath('b.txt'))
    setStatus([changed('a.txt'), changed('b.txt', 'staged'), changed('c.txt')])
    await click(button('Stage'))

    expect(app.api.git.stage.mock.calls).toEqual([[alpha.path, ['b.txt']]])
    expect(app.now.status.find((entry) => entry.path === 'b.txt')?.staged).toBe(true)
    expect(app.now.selection.focusedStatusPath).toBe('c.txt')
    expect(app.now.selection.diffSide).toBe('unstaged')
  })

  it('stages the checked files instead of the focused one, and unchecks them', async () => {
    const { app } = await openChanges([changed('a.txt'), changed('b.txt'), changed('c.txt', 'untracked')])
    for (const name of [/b\.txt$/, /c\.txt$/]) {
      await click(within(screen.getByRole('option', { name })).getByRole('checkbox'))
    }
    await click(button('Stage (2)'))

    expect(app.api.git.stage.mock.calls).toEqual([[alpha.path, ['b.txt', 'c.txt']]])
    expect(screen.queryByRole('option', { checked: true })).toBeNull()
  })

  it('all and unstaging all name exactly the files of their list', async () => {
    const { app } = await openChanges([changed('a.txt', 'staged'), changed('b.txt', 'both'), changed('c.txt')])
    await click(button('Stage all'))
    await click(button('Unstage all'))
    expect(app.api.git.stage.mock.calls).toEqual([[alpha.path, ['b.txt', 'c.txt']]])
    expect(app.api.git.unstage.mock.calls).toEqual([[alpha.path, ['a.txt', 'b.txt']]])
  })

  it('that fails goes to the error queue, keeps the focus, refreshes, and a later success ends it', async () => {
    const { app } = await openChanges([changed('a.txt'), changed('b.txt')])
    app.api.repo.refresh.mockClear()
    app.api.git.stage.mockRejectedValueOnce(new Error('Unable to create index.lock'))
    await click(button('Stage'))

    expect(app.now.app.errors).toMatchObject([
      { message: 'Unable to create index.lock', sources: [`stage\0${alpha.path}\0`] }
    ])
    expect(app.now.selection.focusedStatusPath).toBe('a.txt')
    expect(app.api.repo.refresh).toHaveBeenCalledTimes(1)
    expect(button('Stage')).toHaveProperty('disabled', false)

    // Another action's success is not a reason to hide it.
    await click(button('Stash including untracked'))
    expect(app.now.app.errors).toHaveLength(1)
    await click(button('Stage'))
    expect(app.now.app.errors).toEqual([])
  })
})

describe('discarding', () => {
  it('asks first: Cancel does nothing, Discard names the file', async () => {
    const { app, setStatus } = await openChanges([changed('a.txt'), changed('b.txt')])
    await click(button('Discard'))
    expect(screen.getByRole('dialog', { name: 'Discard changes' }).textContent).toContain('a.txt')
    await click(button('Cancel'))
    expect(app.api.git.discard).not.toHaveBeenCalled()
    expect(app.now.selection.focusedStatusPath).toBe('a.txt')

    await click(button('Discard'))
    setStatus([changed('b.txt')])
    await click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Discard' }))
    expect(app.api.git.discard.mock.calls).toEqual([[alpha.path, ['a.txt']]])
    expect(app.now.selection.focusedStatusPath).toBe('b.txt')
  })
})

describe('as a tree', () => {
  const FILES = [changed('src/a.txt'), changed('src/lib/b.txt'), changed('src/lib/c.txt', 'untracked'), changed('top.txt')]
  const asTree = (initial = FILES) => openChanges(initial, { fileListView: 'tree' })
  const tree = (): HTMLElement => screen.getByRole('tree', { name: 'Changed files' })
  const row = (name: string | RegExp): HTMLElement => within(tree()).getByRole('treeitem', { name })
  const names = (): (string | null)[] =>
    within(tree())
      .queryAllByRole('treeitem')
      .map((el) => el.getAttribute('aria-label'))
  const active = (): string | null | undefined =>
    document.getElementById(tree().getAttribute('aria-activedescendant') ?? '')?.getAttribute('aria-label')
  const box = (el: HTMLElement): HTMLInputElement => within(el).getByRole('checkbox')
  const press = async (key: string): Promise<void> => {
    act(() => void fireEvent.keyDown(tree(), { key }))
    await settle()
  }

  // Closed folders are remembered per repository until the app closes.
  afterEach(async () => {
    for (const el of screen.queryAllByRole('treeitem', { expanded: false })) await click(el)
  })

  it('starts on the first file of the tree and walks rows with the arrow keys', async () => {
    const { app } = await asTree()
    expect(names()).toEqual(['src, 3 files', 'lib, 2 files', 'Modified b.txt', 'Untracked c.txt', 'Modified a.txt', 'Modified top.txt'])
    expect(app.now.selection.focusedStatusPath).toBe('src/lib/b.txt')

    await press('ArrowLeft')
    expect(active()).toBe('lib, 2 files')
    // The diff stays on the file.
    expect(app.now.selection.focusedStatusPath).toBe('src/lib/b.txt')
    await press('ArrowLeft')
    expect(names()).not.toContain('Modified b.txt')
    await press('ArrowDown')
    expect(app.now.selection.focusedStatusPath).toBe('src/a.txt')
    await press('Home')
    await press('ArrowRight')
    expect(active()).toBe('lib, 2 files')
    await press('Enter')
    expect(names()).toContain('Modified b.txt')
    await press('ArrowRight')
    expect(active()).toBe('Modified b.txt')
  })

  it('checks every file of a folder, with a mixed state in between', async () => {
    const { app } = await asTree()
    await click(box(row('lib, 2 files')))
    expect(row('lib, 2 files').getAttribute('aria-checked')).toBe('true')
    expect(row('src, 3 files').getAttribute('aria-checked')).toBe('mixed')
    expect(box(row('src, 3 files')).indeterminate).toBe(true)
    await click(button('Stage (2)'))
    expect(app.api.git.stage.mock.calls).toEqual([[alpha.path, ['src/lib/b.txt', 'src/lib/c.txt']]])

    // Space on the folder: the rest first, then none.
    await press('Home')
    await press(' ')
    expect(row('src, 3 files').getAttribute('aria-checked')).toBe('true')
    await press(' ')
    expect(row('src, 3 files').getAttribute('aria-checked')).toBe('false')
  })

  it('stages a folder from its menu and goes on to the next file', async () => {
    const { app, setStatus } = await asTree()
    act(() => void fireEvent.contextMenu(row('lib, 2 files')))
    setStatus([changed('src/a.txt'), changed('src/lib/b.txt', 'staged'), changed('src/lib/c.txt', 'staged'), changed('top.txt')])
    await click(screen.getByRole('menuitem', { name: 'Stage 2 files' }))
    expect(app.api.git.stage.mock.calls).toEqual([[alpha.path, ['src/lib/b.txt', 'src/lib/c.txt']]])
    expect(app.now.selection).toMatchObject({ focusedStatusPath: 'src/a.txt', diffSide: 'unstaged' })
    expect(active()).toBe('Modified a.txt')

    act(() => void fireEvent.contextMenu(row('src/lib, 2 files')))
    await click(screen.getByRole('menuitem', { name: 'Unstage 2 files' }))
    expect(app.api.git.unstage.mock.calls).toEqual([[alpha.path, ['src/lib/b.txt', 'src/lib/c.txt']]])
  })

  it('goes back to the file and the folder when staging the folder fails', async () => {
    const { app } = await asTree()
    await press('ArrowLeft')
    app.api.git.stage.mockRejectedValueOnce(new Error('index.lock'))
    await click(button('Stage (2)'))
    expect(app.now.app.errors).toHaveLength(1)
    expect(app.now.selection.focusedStatusPath).toBe('src/lib/b.txt')
    expect(active()).toBe('lib, 2 files')
  })

  it('discards the files of a folder it may discard, after the question', async () => {
    const submodule = { ...changed('src/sub'), submodule: { newCommits: true, modifiedContent: false, untrackedContent: false } }
    const { app } = await asTree([...FILES, submodule, changed('src/x.txt', 'conflicted')])
    act(() => void fireEvent.contextMenu(row('src, 5 files')))
    expect(screen.getByRole('menuitem', { name: 'Stage 5 files (1 as resolved)' })).toBeTruthy()
    await click(screen.getByRole('menuitem', { name: 'Discard changes in 3 files' }))
    const dialog = screen.getByRole('dialog', { name: 'Discard changes' })
    expect(dialog.textContent).toContain('3 files')
    expect(app.api.git.discard).not.toHaveBeenCalled()
    await click(within(dialog).getByRole('button', { name: 'Discard' }))
    expect(app.api.git.discard.mock.calls).toEqual([[alpha.path, ['src/lib/b.txt', 'src/lib/c.txt', 'src/a.txt']]])
  })

  it('filters to matching files in their opened folders, and folder actions keep to them', async () => {
    const { app } = await asTree()
    await click(row('src, 3 files'))
    expect(names()).toEqual(['src, 3 files', 'Modified top.txt'])
    const filter = screen.getByRole('textbox', { name: 'Filter files' })
    act(() => void fireEvent.change(filter, { target: { value: 'b.txt' } }))
    await settle()
    expect(names()).toEqual(['src/lib, 1 file', 'Modified b.txt'])
    act(() => void fireEvent.contextMenu(row('src/lib, 1 file')))
    await click(screen.getByRole('menuitem', { name: 'Stage 1 file' }))
    expect(app.api.git.stage.mock.calls).toEqual([[alpha.path, ['src/lib/b.txt']]])

    act(() => void fireEvent.change(filter, { target: { value: '' } }))
    await settle()
    expect(names()).toEqual(['src, 3 files', 'Modified top.txt'])
  })

  it('keeps the file, the checks and the closed folders between list and tree and over a refresh', async () => {
    const { app, setStatus } = await asTree()
    await click(row('Untracked c.txt'))
    await click(box(row('Untracked c.txt')))
    await click(row('lib, 2 files'))
    await click(button('List'))
    expect(app.api.prefs.set).toHaveBeenLastCalledWith({ fileListView: 'list' })
    expect(screen.queryByRole('tree', { name: 'Changed files' })).toBeNull()
    expect(screen.getByRole('option', { selected: true }).getAttribute('aria-label')).toBe('Untracked src/lib/c.txt')
    expect(screen.getAllByRole('option', { checked: true })).toHaveLength(1)

    await click(button('Tree'))
    setStatus([...FILES, changed('zz.txt')])
    await app.emit((events) => events.changed(saveOf('zz.txt')))
    expect(names()).toEqual(['src, 3 files', 'lib, 2 files', 'Modified a.txt', 'Modified top.txt', 'Modified zz.txt'])
    expect(app.now.selection.focusedStatusPath).toBe('src/lib/c.txt')
    expect(active()).toBe('lib, 2 files')
    expect(button('Stage (1)')).toBeTruthy()
  })
})

describe('discarding a file that a folder replaced', () => {
  it('says that the folder goes to the Trash', async () => {
    await openChanges([changed('a.txt'), changed('a.txt/new.txt', 'untracked')])
    await click(button('Discard'))
    expect(screen.getByRole('dialog').textContent).toMatch(/a\.txt: this is in the way .* goes to the Trash with everything in it/)
  })
})

describe('stashes', () => {
  it("explain each button with the app's hint only", async () => {
    const { app } = await openChanges([changed('a.txt')])
    app.api.git.stashList.mockResolvedValue([{ reflogSelector: 'stash@{0}', sha: sha(9), message: 'WIP' } as StashEntry])
    await click(button('Stash including untracked'))
    await click(button(/^Stashes/))
    for (const name of ['Stash including untracked', 'Stash with options…', 'View', 'Apply', 'Pop', 'Drop']) {
      expect(button(name).title, name).toBe('')
      expect(button(name).dataset.hint, name).toBeTruthy()
    }
  })
})

describe('committing', () => {
  it('says that amending can be undone', async () => {
    const { app } = await openChanges([changed('a.txt', 'staged')])
    expect(screen.queryByText(/Repository → Recovery/)).toBeNull()
    await click(screen.getByRole('checkbox', { name: 'Amend last commit' }))
    expect(screen.getByText(/^Replaces HEAD .*Repository → Recovery\.$/)).toBeTruthy()
    // The form remembers it for the next test.
    await click(screen.getByRole('checkbox', { name: 'Amend last commit' }))
    expect(app.api.git.commit).not.toHaveBeenCalled()
  })

  it('sends the message and clears it; a failed commit keeps it', async () => {
    const { app, setStatus } = await openChanges([changed('a.txt', 'staged'), changed('b.txt')])
    const box = (): HTMLTextAreaElement => screen.getByRole('textbox', { name: 'Commit message' })
    act(() => void fireEvent.change(box(), { target: { value: 'Fix the parser\n' } }))

    app.api.git.commit.mockRejectedValueOnce(new Error('pre-commit hook failed'))
    await click(button('Commit'))
    expect(box().value).toBe('Fix the parser\n')
    expect(app.now.app.errors).toMatchObject([{ message: 'pre-commit hook failed' }])

    setStatus([changed('b.txt')])
    await click(button('Commit'))
    expect(app.api.git.commit).toHaveBeenLastCalledWith(alpha.path, 'Fix the parser', false)
    expect(box().value).toBe('')
    expect(app.now.app.errors).toEqual([])
  })
})

describe('while a fetch runs', () => {
  const messageBox = (): HTMLTextAreaElement => screen.getByRole('textbox', { name: 'Commit message' })
  const enabled = (name: string | RegExp): boolean => !(button(name) as HTMLButtonElement).disabled

  /** Changes with a fetch under way, which ends when the test answers it. */
  async function whileFetching(initial: StatusEntry[]) {
    const changes = await openChanges(initial)
    const fetched = deferred<RemoteOpResult>()
    changes.app.api.git.fetch.mockReturnValue(fetched.promise)
    await changes.app.run(({ git }) => git.runSync('fetch'))
    expect(changes.app.now.app.busy).toBe(true)
    return { ...changes, fetched }
  }

  it('stages, stashes and commits, by button and key', async () => {
    const { app, setStatus } = await whileFetching([changed('a.txt'), changed('b.txt', 'staged')])
    expect(['Stage', 'Stage all', 'Unstage all', 'Discard', 'Stash including untracked'].map(enabled)).toEqual(
      [true, true, true, true, true]
    )
    setStatus([changed('a.txt', 'staged'), changed('b.txt', 'staged')])
    await click(button('Stage'))
    expect(app.api.git.stage.mock.calls).toEqual([[alpha.path, ['a.txt']]])

    act(() => void fireEvent.change(messageBox(), { target: { value: 'Beside the fetch' } }))
    setStatus([])
    act(() => void fireEvent.keyDown(messageBox(), { key: 'Enter', ctrlKey: true }))
    await settle()
    expect(app.api.git.commit.mock.calls).toEqual([[alpha.path, 'Beside the fetch', false]])
    expect(app.now.app.errors).toEqual([])
    // Everything that depends on what is fetched stays off.
    expect(app.now.app.busy).toBe(true)
  })

  it('and when it ends, keeps the message, the checks and the file chosen meanwhile', async () => {
    const { app, fetched } = await whileFetching([changed('a.txt'), changed('b.txt'), changed('c.txt')])
    act(() => void fireEvent.change(messageBox(), { target: { value: 'Half a mess' } }))
    await click(within(screen.getByRole('option', { name: /c\.txt$/ })).getByRole('checkbox'))
    await app.run(({ selection }) => selection.setFocusedStatusPath('b.txt'))

    fetched.resolve({ outcome: 'done' })
    await settle(200)
    expect(app.now.app.busy).toBe(false)
    expect(messageBox().value).toBe('Half a mess')
    expect(app.now.selection.focusedStatusPath).toBe('b.txt')
    expect(button('Stage (1)')).toBeTruthy()
  })

  it('shows the status after the commit, also when the refresh after the fetch answers last', async () => {
    const { app, fetched, setStatus } = await whileFetching([changed('a.txt', 'staged')])
    act(() => void fireEvent.change(messageBox(), { target: { value: 'Quick' } }))
    const afterFetch = deferred<RepoSessionSnapshot>()
    app.api.repo.refresh.mockReturnValueOnce(afterFetch.promise)
    fetched.resolve({ outcome: 'done' })
    await settle()

    setStatus([])
    await click(button('Commit'))
    expect(app.now.status).toEqual([])
    afterFetch.resolve(snapshot({ status: [changed('a.txt', 'staged')], historyFingerprint: 'refs-old' }))
    await settle(200)
    expect(app.now.status).toEqual([])
  })

  it('commits at once with "Push to remote" on, and pushes when the fetch is over', async () => {
    const { app, fetched, setStatus } = await whileFetching([changed('a.txt', 'staged')])
    app.api.repo.branches.mockResolvedValue([branch('main', { current: true, upstream: 'origin/main' })])
    act(() => void fireEvent.change(messageBox(), { target: { value: 'And push' } }))
    await click(screen.getByRole('checkbox', { name: 'Push to remote' }))
    setStatus([])
    await click(button('Commit'))
    expect(app.api.git.commit).toHaveBeenCalledTimes(1)
    expect(app.now.status).toEqual([])
    expect(app.api.git.push).not.toHaveBeenCalled()

    fetched.resolve({ outcome: 'done' })
    await settle(200)
    expect(app.api.git.push).toHaveBeenCalledTimes(1)
    expect(app.now.app.errors).toEqual([])
  })

  it('says so when that push has no repository to come back to', async () => {
    const { app, fetched } = await whileFetching([changed('a.txt', 'staged')])
    act(() => void fireEvent.change(messageBox(), { target: { value: 'And push' } }))
    await click(screen.getByRole('checkbox', { name: 'Push to remote' }))
    await click(button('Commit'))
    await app.run(({ session }) => session.setActiveRepo(beta))
    fetched.resolve({ outcome: 'done' })
    await settle(200)
    expect(app.api.git.push).not.toHaveBeenCalled()
    expect(app.now.app.errors).toMatchObject([{ message: expect.stringContaining('Open alpha and push from Sync') }])
  })
})

describe('the focused file after a refresh', () => {
  it('stays while it is changed, follows its changes to the other side, and else moves to the first', async () => {
    const { app, setStatus } = await openChanges([changed('a.txt'), changed('b.txt')])
    await app.run(({ selection }) => selection.setFocusedStatusPath('b.txt'))
    const refresh = (): Promise<void> => app.emit((events) => events.changed(saveOf('b.txt')))

    setStatus([changed('0.txt'), changed('a.txt'), changed('b.txt')])
    await refresh()
    expect(app.now.selection.focusedStatusPath).toBe('b.txt')

    setStatus([changed('0.txt'), changed('b.txt', 'staged')])
    await refresh()
    expect(app.now.selection).toMatchObject({ focusedStatusPath: 'b.txt', diffSide: 'staged' })

    setStatus([changed('0.txt')])
    await refresh()
    expect(app.now.selection).toMatchObject({ focusedStatusPath: '0.txt', diffSide: 'unstaged' })
  })

  it('stays in Changes on the first file of a repository opened from there', async () => {
    const { app, setStatus } = await openChanges([changed('a.txt')])
    setStatus([changed('beta.txt')])
    await app.run(({ session }) => session.setActiveRepo(beta))
    expect(app.now.selection.selection).toEqual({ kind: 'working-copy' })
    expect(app.now.selection.focusedStatusPath).toBe('beta.txt')
    expect(app.api.history.workingTreeDiff).toHaveBeenLastCalledWith({
      repoPath: beta.path,
      path: 'beta.txt',
      side: 'unstaged'
    })
  })
})

describe('opening another repository', () => {
  it.each([
    ['from Changes', async (app: RenderedApp) => app.run(({ session }) => session.setActiveRepo(beta))],
    [
      'and then Changes before its status is there',
      async (app: RenderedApp) => {
        await app.run(({ git }) => git.selectRepo(beta))
        await app.run(({ tree }) => tree.selectWorkingCopy())
      }
    ]
  ])('%s shows nothing of the one before and asks for none of its files there', async (_name, open) => {
    const { app } = await openChanges([changed('alpha.txt', 'conflicted')])
    const answer = deferred<RepoSessionSnapshot>()
    app.api.repo.refresh.mockReturnValue(answer.promise)
    app.api.history.workingTreeDiff.mockClear()
    await open(app)
    await settle(200)

    expect(app.api.history.workingTreeDiff).not.toHaveBeenCalled()
    expect(app.now.status).toEqual([])
    expect(app.now.selection).toMatchObject({ focusedStatusPath: null, diff: null, diffLoading: false })
    expect(screen.queryByRole('option', { name: /alpha/ })).toBeNull()
    // Not known yet is not the same as no changes.
    expect(screen.queryByText('Working tree clean')).toBeNull()
    expect(screen.getByText('Loading changes…')).toBeTruthy()

    answer.resolve(snapshot({ status: [changed('beta.txt')] }))
    await settle()
    expect(app.api.history.workingTreeDiff.mock.calls).toEqual([
      [{ repoPath: beta.path, path: 'beta.txt', side: 'unstaged' }]
    ])
    expect(app.now.selection.diff?.path).toBe('beta.txt')
  })

  it('does not offer to abort the merge of the one before', async () => {
    const app = await renderApp(
      { repos: [alpha, beta], overrides: { repo: { refresh: async () => snapshot({ mergeInProgress: true }) } } },
      <Pane />
    )
    await app.run(({ tree }) => tree.selectWorkingCopy())
    expect(app.now.session.mergeInProgress).toBe(true)
    app.api.repo.refresh.mockReturnValue(deferred<RepoSessionSnapshot>().promise)
    await app.run(({ session }) => session.setActiveRepo(beta))
    expect(app.now.session.mergeInProgress).toBe(false)
  })
})

describe('diffs of changed files', () => {
  it('shows the diff of the file focused last, whatever order the answers arrive in', async () => {
    const { app } = await openChanges([changed('a.txt'), changed('b.txt')])
    const slow = deferred<DiffResult>()
    app.api.history.workingTreeDiff.mockReturnValueOnce(slow.promise)
    await app.run(({ selection }) => selection.setFocusedStatusPath('b.txt'))
    await app.run(({ selection }) => selection.setFocusedStatusPath('a.txt'))
    slow.resolve(diffOf('b.txt'))
    await settle()
    expect(app.now.selection.diff?.path).toBe('a.txt')
    // The diff shown before is reloaded after a short delay.
    await settle(200)
    expect(app.now.selection.diff?.path).toBe('a.txt')
    expect(app.now.selection.diffLoading).toBe(false)
  })

  it('reloads once for a burst of saves of the focused file, and not for another file', async () => {
    const { app } = await openChanges([changed('a.txt'), changed('b.txt')])
    app.api.history.workingTreeDiff.mockClear()
    await app.emit((events) => events.changed(saveOf('b.txt')))
    await settle(200)
    expect(app.api.history.workingTreeDiff).not.toHaveBeenCalled()

    await app.emit((events) => events.changed(saveOf('a.txt')))
    await settle(50)
    await app.emit((events) => events.changed(saveOf('a.txt')))
    await settle(200)
    expect(app.api.history.workingTreeDiff).toHaveBeenCalledTimes(1)
  })
})

describe('commit details', () => {
  const load = async () => historyPage(commits(5, 1))

  it('load only for the commit the selection stops at', async () => {
    const app = await renderApp({ overrides: { history: { load } } })
    await settle(200)
    app.api.history.commitDetail.mockClear()
    for (const n of [4, 3, 2]) await app.run(({ tree }) => tree.selectCommit(sha(n)))
    await settle(200)

    expect(app.api.history.commitDetail.mock.calls).toEqual([[alpha.path, sha(2)]])
    expect(app.now.selection.detail?.commit.sha).toBe(sha(2))
    expect(app.api.history.fileDiff).toHaveBeenLastCalledWith(expect.objectContaining({ sha: sha(2), path: 'README.md' }))
    expect(app.now.selection.diff?.path).toBe('README.md')
  })

  it('that fail say so, except for a commit that no longer exists', async () => {
    const app = await renderApp({ overrides: { history: { load } } })
    await settle(200)
    app.api.history.commitDetail.mockRejectedValueOnce(new Error('fatal: bad object 0000'))
    await app.run(({ tree }) => tree.selectCommit(sha(4)))
    await settle(200)
    expect(app.now.selection.selection).toBeNull()
    expect(app.now.app.errors).toEqual([])

    app.api.history.commitDetail.mockRejectedValueOnce(new Error('disk read error'))
    await app.run(({ tree }) => tree.selectCommit(sha(3)))
    await settle(200)
    expect(app.now.app.errors).toMatchObject([
      { message: 'disk read error', sources: [`view:commit\0${alpha.path}\0${sha(3)}`] }
    ])
  })

  it('stay loaded while Changes is shown, and going back selects the same commit', async () => {
    const app = await renderApp({ overrides: { history: { load } } })
    await app.run(({ tree }) => tree.selectCommit(sha(3)))
    await settle(200)
    app.api.history.commitDetail.mockClear()
    await app.run(({ tree }) => tree.selectWorkingCopy())
    await app.run(({ tree }) => tree.goHistory())
    await settle(200)
    expect(app.now.selection.selectedSha).toBe(sha(3))
    expect(app.api.history.commitDetail).not.toHaveBeenCalled()
  })
})

describe('submodules', () => {
  const flags = { newCommits: false, modifiedContent: false, untrackedContent: false }
  const submodule = (path: string, over: Partial<typeof flags>): StatusEntry => ({ ...changed(path), submodule: { ...flags, ...over } })

  it('have a badge, are staged when they moved, and are never discarded', async () => {
    const nested: StatusEntry = { ...changed('tools/', 'untracked'), nestedRepo: true }
    const { app } = await openChanges([
      submodule('vendor/a', { newCommits: true }),
      submodule('vendor/b', { modifiedContent: true }),
      nested,
      changed('z.txt')
    ])
    const row = screen.getByRole('option', { name: /submodule vendor\/a$/ })
    expect(within(row).getByText('Submodule')).toBeTruthy()
    expect(within(screen.getByRole('option', { name: /nested repository tools/ })).getByText('Nested repo')).toBeTruthy()

    act(() => void fireEvent.contextMenu(row))
    await settle()
    const item = (name: string): HTMLElement => screen.getByRole('menuitem', { name })
    expect(item('Discard changes')).toMatchObject({ disabled: true, title: 'Discard changes to a submodule in the submodule itself' })
    expect(item('Open in terminal')).toHaveProperty('disabled', false)
    expect(screen.queryByRole('menuitem', { name: /Blame|File history/ })).toBeNull()
    app.api.repo.addNested.mockResolvedValueOnce({ outcome: 'added', repo: beta })
    await click(item('Add as repository'))
    expect(app.api.repo.addNested.mock.calls).toEqual([[alpha.path, 'vendor/a']])
  })

  it('with only changed content are left out of Stage all', async () => {
    const { app } = await openChanges([submodule('vendor/a', { newCommits: true }), submodule('vendor/b', { modifiedContent: true }), changed('z.txt')])
    await click(button('Stage all'))
    expect(app.api.git.stage.mock.calls).toEqual([[alpha.path, ['vendor/a', 'z.txt']]])
  })

  it('are summed up instead of diffed', () => {
    const diff: DiffResult = {
      path: 'vendor/a',
      oldText: '',
      newText: '',
      binary: false,
      submodule: {
        old: { sha: sha(1), subject: 'one' },
        new: { sha: sha(2), subject: 'two' },
        checkedOut: true,
        counts: { added: 25, removed: 0 },
        added: [{ sha: sha(2), subject: 'two' }],
        removed: [],
        modifiedContent: false,
        untrackedContent: false,
        conflicted: false
      }
    }
    render(<WholeFileSummary diff={diff} side="unstaged" />)
    const region = screen.getByRole('region', { name: 'Summary of vendor/a' })
    expect(within(region).getByText('Submodule has 25 new commits')).toBeTruthy()
    expect(within(region).getByText('and 24 more')).toBeTruthy()
  })
})
