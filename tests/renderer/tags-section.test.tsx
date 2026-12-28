import { act, fireEvent, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { AppPreferences, TagInfo } from '@shared/ipc'
import { RepoSidebar } from '@renderer/src/shell/RepoSidebar'
import { useSession } from '@renderer/src/state/RepoSessionProvider'
import { deferred } from './helpers/fake-api'
import { commit, commits, historyPage, repository, sha, snapshot } from './helpers/fixtures'
import { renderApp, settle, type RenderedApp } from './helpers/render-app'

const alpha = repository('alpha', { remotes: [{ name: 'origin', url: 'https://example.com/alpha.git' }] })

const tag = (name: string, date: number, fields: Partial<TagInfo> = {}): TagInfo => ({
  name, date, sha: sha(50), annotated: false, subject: null, ...fields
})
const TAGS = [
  tag('app/v2', 300, { annotated: true, subject: 'Second app' }),
  tag('v1.10', 200, { annotated: true, subject: 'Tenth' }),
  tag('v1.9', 200),
  tag('v2.0', 100, { sha: sha(1) }),
  tag('data', 50, { sha: null })
]

function Sidebar(): React.JSX.Element | null {
  return useSession().activeRepo ? <RepoSidebar /> : null
}

async function openSidebar(tags: TagInfo[] = TAGS, prefs: Partial<AppPreferences> = { tagsExpanded: true }): Promise<RenderedApp> {
  return renderApp(
    {
      repos: [alpha],
      prefs,
      overrides: {
        repo: {
          tags: async () => tags,
          refresh: async () => snapshot({ repository: alpha, tags: { count: tags.length, fingerprint: 'tags-1' } })
        }
      }
    },
    <Sidebar />
  )
}

const tree = (): HTMLElement => screen.getByRole('tree', { name: 'Tags' })
const names = (): string[] => [...tree().querySelectorAll('[role="treeitem"]')].map((row) => row.getAttribute('data-branch') ?? `${row.getAttribute('title')}/`)
const row = (name: string): HTMLElement => tree().querySelector<HTMLElement>(`[data-branch="${name}"]`)!
const item = (name: string): HTMLButtonElement => screen.getByRole('menuitem', { name })
async function openMenu(name: string): Promise<void> {
  act(() => void fireEvent.contextMenu(row(name)))
  await settle()
}
async function press(target: HTMLElement): Promise<void> {
  act(() => void fireEvent.click(target))
  await settle()
}

describe('the Tags section', () => {
  it('starts closed with its count, and reads the tags only once it is open', async () => {
    const app = await openSidebar(TAGS, {})
    const header = screen.getByRole('button', { name: 'Tags 5' })
    expect(header.getAttribute('aria-expanded')).toBe('false')
    expect(app.api.repo.tags).not.toHaveBeenCalled()

    await press(header)
    expect(app.api.prefs.set).toHaveBeenCalledWith({ tagsExpanded: true })
    expect(app.api.repo.tags).toHaveBeenCalledTimes(1)
    // Folders first; then the newest, and the higher version of two from the same moment.
    expect(names()).toEqual(['app/', 'v1.10', 'v1.9', 'v2.0', 'data'])
    expect(row('v1.10').textContent).toContain('annotated')
    expect(row('v1.9').textContent).not.toContain('annotated')
    expect(row('v1.10').title).toContain('Tenth')
  })

  it('reloads when a tag changed, not on every refresh', async () => {
    const app = await openSidebar()
    await app.run(({ session }) => session.afterGitMutation({ history: 'none' }))
    expect(app.api.repo.tags).toHaveBeenCalledTimes(1)
    app.api.repo.refresh.mockResolvedValue(snapshot({ repository: alpha, tags: { count: 1, fingerprint: 'tags-2' } }))
    app.api.repo.tags.mockResolvedValue([tag('v3', 400)])
    await app.run(({ session }) => session.afterGitMutation({ history: 'none' }))
    expect(names()).toEqual(['v3'])
  })

  it('opens for the filter of the sidebar and shows what matches', async () => {
    await openSidebar(TAGS, {})
    act(() => void fireEvent.change(screen.getByLabelText('Filter branches and tags'), { target: { value: 'v2' } }))
    await settle()
    expect(names()).toEqual(['app/v2', 'v2.0'])
    expect(screen.getByRole('button', { name: 'Tags 2/5' })).toHaveProperty('disabled', true)
  })

  it('renders the first rows of a long list, and more on request', async () => {
    await openSidebar(Array.from({ length: 250 }, (_, i) => tag(`v${i}`, i)))
    expect(names()).toHaveLength(200)
    expect(names()[0]).toBe('v249')
    // By text: roles are slow to work out for this many rows.
    await press(screen.getByText('Show 50 more of 250'))
    expect(names()).toHaveLength(250)
    expect(document.activeElement).toBe(row('v49'))
    expect(screen.queryByText(/more of/)).toBeNull()
  })
})

describe('showing a tag in History', () => {
  it('loads the history down to its commit with Enter', async () => {
    const app = await openSidebar()
    app.api.history.load.mockResolvedValueOnce(historyPage(commits(52, 49), { revealed: true }))
    act(() => void fireEvent.keyDown(row('v1.10'), { key: 'Enter' }))
    await settle()
    expect(app.api.history.load.mock.lastCall?.[0]).toMatchObject({ revealSha: sha(50) })
    expect(app.now.selection.selectedSha).toBe(sha(50))
  })

  it('shows only the commit, and says why, when the list cannot reach it', async () => {
    const app = await openSidebar()
    app.api.history.load
      .mockResolvedValueOnce(historyPage([commit(99)], { revealed: false }))
      .mockResolvedValueOnce(historyPage([commit(50)]))
    act(() => void fireEvent.doubleClick(row('v1.10')))
    await settle()
    expect(app.now.history.search).toBe(sha(50))
    expect(app.now.selection.selectedSha).toBe(sha(50))
    expect(app.now.history.notice).toMatch(/^v1\.10 is more than 10,000 commits down/)
    expect(app.now.app.errors).toEqual([])
  })

  it('says so for a tag that leads to no commit', async () => {
    const app = await openSidebar()
    act(() => void fireEvent.doubleClick(row('data')))
    await settle()
    expect(app.now.app.errors.map((e) => e.message)).toEqual(['data: This tag does not lead to a commit.'])
  })
})

describe('the menu of a tag', () => {
  it('has the actions of its commit and of the tag', async () => {
    await openSidebar()
    await openMenu('v1.10')
    expect(screen.getAllByRole('menuitem').map((entry) => entry.textContent)).toEqual([
      'Show in history', 'Compare with HEAD', 'Check out this tag', 'New branch here', 'New worktree here…',
      'Push tag v1.10', 'Delete tag v1.10', 'Delete tag v1.10 on remote', 'Copy name'
    ])
    expect(screen.getAllByRole('menuitem').some((entry) => (entry as HTMLButtonElement).disabled)).toBe(false)
  })

  it('says why items are off: HEAD is there, or there is no commit', async () => {
    await openSidebar()
    await openMenu('v2.0')
    expect(item('Check out this tag')).toMatchObject({ disabled: true, title: 'HEAD is on this commit already.' })
    act(() => void fireEvent.keyDown(item('Copy name'), { key: 'Escape' }))
    await openMenu('data')
    for (const name of ['Show in history', 'Compare with HEAD', 'Check out this tag', 'New branch here', 'New worktree here…']) {
      expect(item(name)).toMatchObject({ disabled: true, title: 'This tag does not lead to a commit.' })
    }
    expect(item('Delete tag data').disabled).toBe(false)
  })

  it('still compares and copies while a fetch runs, and says why the rest is off', async () => {
    const app = await openSidebar()
    app.api.git.fetch.mockReturnValueOnce(deferred<{ outcome: 'done' }>().promise)
    await app.run(({ git }) => git.runSync('fetch'))
    await openMenu('v1.10')
    for (const name of ['Show in history', 'Check out this tag', 'New branch here', 'New worktree here…', 'Push tag v1.10', 'Delete tag v1.10', 'Delete tag v1.10 on remote']) {
      expect(item(name)).toMatchObject({ disabled: true, title: 'Another Git action is still running.' })
    }
    for (const name of ['Compare with HEAD', 'Copy name']) expect(item(name).disabled).toBe(false)
  })

  it('checks out the commit and deletes the tag after a question each', async () => {
    const app = await openSidebar()
    await openMenu('v1.10')
    await press(item('Check out this tag'))
    expect(screen.getByRole('dialog').textContent).toContain('Check out v1.10?')
    await press(screen.getByRole('button', { name: 'Check out' }))
    expect(app.api.git.checkout.mock.calls).toEqual([[alpha.path, sha(50)]])

    await openMenu('v1.10')
    await press(item('Delete tag v1.10'))
    expect(screen.getByRole('dialog').textContent).toContain('Recovery')
    expect(app.api.git.deleteTag).not.toHaveBeenCalled()
    await press(screen.getByRole('button', { name: 'Delete tag' }))
    expect(app.api.git.deleteTag.mock.calls).toEqual([[alpha.path, 'v1.10']])
  })
})
