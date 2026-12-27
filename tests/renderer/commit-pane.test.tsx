import { act, fireEvent, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { FileChange, RepoSessionSnapshot } from '@shared/ipc'
import { CommitDetailPane } from '@renderer/src/features/commit-detail/CommitDetailPane'
import { commit, commits, historyPage, sha, snapshot } from './helpers/fixtures'
import { renderApp, settle, type RenderedApp } from './helpers/render-app'

async function showCommit(
  n: number,
  { state = {}, files = [] }: { state?: Partial<RepoSessionSnapshot>; files?: FileChange[] } = {}
): Promise<RenderedApp> {
  const app = await renderApp(
    {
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
