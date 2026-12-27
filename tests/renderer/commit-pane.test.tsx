import { act, fireEvent, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { AppPreferences, FileChange, RepoSessionSnapshot } from '@shared/ipc'
import { CommitDetailPane } from '@renderer/src/features/commit-detail/CommitDetailPane'
import { commit, commits, historyPage, sha, snapshot } from './helpers/fixtures'
import { renderApp, settle, type RenderedApp } from './helpers/render-app'

async function showCommit(
  n: number,
  {
    state = {},
    files = [],
    prefs = {}
  }: { state?: Partial<RepoSessionSnapshot>; files?: FileChange[]; prefs?: Partial<AppPreferences> } = {}
): Promise<RenderedApp> {
  const app = await renderApp(
    {
      prefs,
      overrides: {
        repo: { refresh: async () => snapshot(state) },
        history: {
          load: async () => historyPage(commits(3, 1)),
          commitDetail: async (_repoPath, id) => ({ commit: commit(n, { sha: id }), files })
        }
      }
    },
    <CommitDetailPane />
  )
  await app.run(({ tree }) => tree.selectCommit(sha(n)))
  await settle(200)
  return app
}

const isDisabled = (name: string): boolean => screen.getByRole<HTMLButtonElement>('button', { name }).disabled
const COMBINE = ['Merge into current', 'Rebase onto']

describe('Merge into current and Rebase onto', () => {
  it('are offered for another commit than HEAD', async () => {
    await showCommit(2)
    expect(COMBINE.map(isDisabled)).toEqual([false, false])
  })

  it('are not offered for HEAD', async () => {
    await showCommit(3)
    expect(COMBINE.map(isDisabled)).toEqual([true, true])
  })

  it.each<Partial<RepoSessionSnapshot>>([
    { mergeInProgress: true },
    { rebaseInProgress: true },
    { sequencerOp: 'revert' }
  ])('wait while the repository is in the middle of %j', async (state) => {
    await showCommit(2, { state })
    expect(COMBINE.map(isDisabled)).toEqual([true, true])
  })
})

describe('the menu of a file in a commit', () => {
  const files: FileChange[] = [
    { path: 'kept.txt', status: 'modified' },
    { path: 'gone.txt', status: 'deleted' }
  ]
  const openMenu = async (name: RegExp): Promise<void> => {
    act(() => void fireEvent.contextMenu(screen.getByRole('option', { name })))
    await settle()
  }
  const item = (name: RegExp | string): HTMLButtonElement => screen.getByRole('menuitem', { name })
  const NEEDS_FILE = ['Blame', 'Open in editor', /^(Show in folder|Reveal in Finder)$/]

  it('offers nothing that needs the file when the commit deleted it', async () => {
    await showCommit(2, { files })
    await openMenu(/gone\.txt/)
    expect(NEEDS_FILE.map((name) => item(name).disabled)).toEqual([true, true, true])
  })

  it('says so when a file deleted since cannot be shown', async () => {
    const app = await showCommit(2, { files })
    app.api.shell.showInFolder.mockRejectedValueOnce(new Error('kept.txt is not in the working tree any more.'))
    await openMenu(/kept\.txt/)
    expect(NEEDS_FILE.map((name) => item(name).disabled)).toEqual([false, false, false])
    act(() => void fireEvent.click(item(NEEDS_FILE[2]!)))
    await settle()
    expect(app.now.app.errors).toMatchObject([{ message: 'kept.txt is not in the working tree any more.' }])
  })
})

describe('the files of a commit as a tree', () => {
  const files: FileChange[] = [
    { path: 'README.md', status: 'modified' },
    { path: 'src/app/main.ts', status: 'renamed', oldPath: 'src/main.ts' },
    { path: 'src/app/ui/view.ts', status: 'added' }
  ]
  const press = async (key: string): Promise<void> => {
    act(() => void fireEvent.keyDown(screen.getByRole('tree', { name: 'Changed files' }), { key }))
    await settle(200)
  }
  const rows = (): (string | null)[] => screen.getAllByRole('treeitem').map((el) => el.textContent)

  it('starts on its first file, and the arrow keys show diffs and close folders', async () => {
    const app = await showCommit(2, { files, prefs: { fileListView: 'tree' } })
    expect(rows()).toEqual(['src/app2', 'ui1', 'Aview.ts', 'Rmain.ts← src/main.ts', 'MREADME.md'])
    expect(app.now.selection.selectedFile?.path).toBe('src/app/ui/view.ts')
    await press('ArrowDown')
    expect(app.now.selection.selectedFile?.path).toBe('src/app/main.ts')
    await press('ArrowLeft')
    await press('ArrowLeft')
    expect(rows()).toEqual(['src/app2', 'MREADME.md'])
    // The folder is active, the diff stays.
    expect(app.now.selection.selectedFile?.path).toBe('src/app/main.ts')

    // The same file and folders after a look at the list.
    act(() => void fireEvent.click(screen.getByRole('button', { name: 'List' })))
    await settle()
    expect(screen.getByRole('option', { selected: true }).textContent).toContain('src/app/main.ts')
    act(() => void fireEvent.click(screen.getByRole('button', { name: 'Tree' })))
    await settle()
    expect(rows()).toEqual(['src/app2', 'MREADME.md'])

    // Another commit starts with every folder open.
    await app.run(({ tree }) => tree.selectCommit(sha(1)))
    await settle(200)
    expect(within(screen.getByRole('tree', { name: 'Changed files' })).getAllByRole('treeitem')).toHaveLength(5)
  })
})
