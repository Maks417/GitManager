import { act, fireEvent, screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { EditableCommits } from '@shared/ipc'
import { EditCommitsModal } from '@renderer/src/features/commit-actions/EditCommitsModal'
import { useGitActions } from '@renderer/src/state/GitActionsProvider'
import { commit, commits, historyPage } from './helpers/fixtures'
import { renderApp, settle } from './helpers/render-app'

const oldest = commit(1)
const range = (extra: Partial<EditableCommits> = {}): EditableCommits => ({
  branch: 'main',
  headSha: commit(3).sha,
  blockedByChanges: false,
  commits: [1, 2, 3].map((n) => ({
    sha: commit(n).sha,
    shortSha: commit(n).shortSha,
    authorName: 'Ann',
    authoredAt: '2026-01-01T00:00:00Z',
    message: `Commit ${n}`,
    onRemote: false
  })),
  ...extra
})
const onClose = vi.fn()

function Dialog(): React.JSX.Element {
  const { editCommits } = useGitActions()
  return <EditCommitsModal commit={oldest} repoPath="/repos/alpha" onClose={onClose} onEdit={editCommits} />
}

const open = async (extra: Partial<EditableCommits> = {}): ReturnType<typeof renderApp> => {
  onClose.mockClear()
  const app = await renderApp(
    { overrides: { git: { editableCommits: async () => range(extra) }, history: { load: async () => historyPage(commits(3, 1)) } } },
    <Dialog />
  )
  await settle()
  return app
}
const rows = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>('[data-edit-commit]')]
const order = (): string[] => rows().map((row) => row.querySelector('.edit-commit-subject')!.textContent)
const press = (key: string, init: object = {}): void =>
  act(() => void fireEvent.keyDown(document.activeElement!, { key, code: /^[a-z]$/.test(key) ? `Key${key.toUpperCase()}` : key, ...init }))
const startButton = (): HTMLButtonElement => screen.getByRole<HTMLButtonElement>('button', { name: 'Start rebase' })

describe('the dialog that edits commits', () => {
  it('starts on the oldest commit, and moves rows with the keyboard, focus included', async () => {
    const app = await open()
    expect(order()).toEqual(['Commit 1', 'Commit 2', 'Commit 3'])
    expect(document.activeElement).toBe(rows()[0])
    expect(startButton().disabled).toBe(true)

    press('ArrowUp', { altKey: true })
    expect(order()).toEqual(['Commit 1', 'Commit 2', 'Commit 3'])
    press('ArrowDown', { altKey: true })
    press('ArrowDown', { altKey: true })
    expect(order()).toEqual(['Commit 2', 'Commit 3', 'Commit 1'])
    expect(document.activeElement).toBe(rows()[2])
    expect(screen.getByRole('status').textContent).toBe('Moved to position 3 of 3')
    press('ArrowUp')
    expect(document.activeElement).toBe(rows()[1])
    press('d')
    expect(screen.getByText(/2 commits stay, 1 is dropped\. The order changes\./)).toBeTruthy()

    act(() => void fireEvent.click(startButton()))
    await settle()
    expect(app.api.git.editCommits.mock.calls).toEqual([
      [
        {
          repoPath: '/repos/alpha',
          from: commit(1).sha,
          headSha: commit(3).sha,
          steps: [
            { sha: commit(2).sha, action: 'keep' },
            { sha: commit(3).sha, action: 'drop' },
            { sha: commit(1).sha, action: 'keep' }
          ]
        }
      ]
    ])
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('says what is wrong with the list, and starts only once it is right', async () => {
    const app = await open()
    press('s')
    expect(screen.getByText(/The first commit cannot be Squash/)).toBeTruthy()
    expect(startButton().disabled).toBe(true)
    for (const row of rows()) {
      act(() => row.focus())
      press('d')
    }
    expect(screen.getByText(/Every commit would be dropped/)).toBeTruthy()

    act(() => rows()[0]!.focus())
    press('k')
    act(() => rows()[1]!.focus())
    press('s')
    const box = screen.getByLabelText<HTMLTextAreaElement>('Message of the 2 commits combined')
    expect(box.value).toBe('Commit 1\n\nCommit 2')
    press('Enter')
    expect(document.activeElement).toBe(box)
    act(() => void fireEvent.change(box, { target: { value: '  ' } }))
    expect(screen.getByText(/Enter a message for/)).toBeTruthy()
    expect(startButton().disabled).toBe(true)
    act(() => void fireEvent.change(box, { target: { value: '# both' } }))
    // Letters typed into the message are no actions.
    press('d')
    expect(rows()[1]!.querySelector('select')!.value).toBe('squash')

    act(() => void fireEvent.click(startButton()))
    await settle()
    expect(app.api.git.editCommits.mock.calls[0]![0].steps).toEqual([
      { sha: commit(1).sha, action: 'keep', message: '# both' },
      { sha: commit(2).sha, action: 'squash' },
      { sha: commit(3).sha, action: 'drop' }
    ])
  })

  it('stays open with the reason when nothing was started', async () => {
    const app = await open()
    app.api.git.editCommits.mockRejectedValueOnce(new Error('The branch changed since this list was loaded.'))
    press('f')
    press('r')
    act(() => void fireEvent.change(screen.getByLabelText(/^New message of/), { target: { value: 'better' } }))
    act(() => void fireEvent.click(startButton()))
    await settle()
    expect(screen.getByText(/The branch changed/)).toBeTruthy()
    expect(onClose).not.toHaveBeenCalled()

    // Typed text is not thrown away without asking.
    act(() => void fireEvent.click(screen.getByRole('button', { name: 'Cancel' })))
    await settle()
    expect(onClose).not.toHaveBeenCalled()
    expect(app.now.app.busy).toBe(false)
  })

  it('warns about pushed commits and uncommitted changes', async () => {
    const { commits: list } = range()
    await open({ blockedByChanges: true, commits: list.map((c, i) => ({ ...c, onRemote: i === 0 })) })
    expect(screen.getByText(/1 of these 3 commits is already on a remote/)).toBeTruthy()
    expect(within(rows()[0]!).getByText('pushed')).toBeTruthy()
    expect(screen.getByText(/Commit or stash your changes first/)).toBeTruthy()
    press('d')
    expect(startButton().disabled).toBe(true)
  })

  it('selects the new HEAD when it is done', async () => {
    const app = await open()
    app.api.git.editCommits.mockResolvedValueOnce({ conflicts: [], editedHead: commit(2).sha })
    press('d')
    act(() => void fireEvent.click(startButton()))
    await settle()
    expect(app.now.selection.selectedSha).toBe(commit(2).sha)
  })

  it('selects the new HEAD also when it was continued after a conflict', async () => {
    const app = await open()
    app.api.git.rebaseContinue.mockResolvedValueOnce({ conflicts: [], editedHead: commit(2).sha })
    await app.run(({ selection }) => selection.setViewMode('changes'))
    await app.run(({ git }) => git.rebaseContinue())
    expect(app.now.selection).toMatchObject({ viewMode: 'history', selectedSha: commit(2).sha })
  })

  it('shows Changes with the reason when Git stopped part way', async () => {
    const app = await open()
    app.api.git.editCommits.mockResolvedValueOnce({ conflicts: [], stopped: 'needs a ticket' })
    press('d')
    act(() => void fireEvent.click(startButton()))
    await settle()
    expect(app.now.selection.viewMode).toBe('changes')
    expect(app.now.app.errors[0]!.message).toContain('needs a ticket')
    expect(onClose).toHaveBeenCalledOnce()
  })
})
