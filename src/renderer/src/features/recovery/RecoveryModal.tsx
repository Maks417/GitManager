import { useEffect, useState } from 'react'
import type React from 'react'
import type { RecoveryEntry, RecoveryPage } from '@shared/ipc'
import { RECOVERY_KEEP_COUNT, RECOVERY_KEEP_DAYS } from '@shared/recovery-limits'
import { Banner, Button, Modal } from '../../components/ui'
import { useAsyncAction } from '../../lib/useAsyncAction'
import { toErrorMessage } from '../../lib/errors'
import { formatRelativeDate } from '../../lib/format'
import { appendRecoveryPage, recoveryReloadLimit } from '../../logic/recovery-pages'
import { useConfirm } from '../../state/ConfirmProvider'
import { useGitActions, useRemoteOp } from '../../state/GitActionsProvider'
import { useAppStatus } from '../../state/AppStatusProvider'
import { useHistoryActions } from '../../state/HistoryProvider'
import { useSessionActions } from '../../state/RepoSessionProvider'
import { CreateBranchModal } from '../branches/CreateBranchModal'

/** What restoring says: a dropped stash brings back untracked files too, a tracked-file backup does not. */
const RESTORE_COPY = {
  worktree: {
    title: 'Restore tracked changes',
    message: 'Apply this backup to the current branch, including its staged changes? Your working tree must be clean. The backup is kept, and Git may report conflicts when the branch has changed.',
    done: 'Restored tracked changes. The backup is still available.'
  },
  stash: {
    title: 'Restore dropped stash',
    message: 'Apply this stash to the current branch, including its untracked files? Your working tree must be clean. The backup is kept, and Git may report conflicts when the branch has changed. Staged changes come back unstaged if they no longer fit the branch.',
    done: 'Restored the stashed changes. The backup is still available.'
  }
}

const SAVED_KIND_LABELS: Record<RecoveryEntry['kind'], string> = {
  commit: 'Saved commit',
  worktree: 'Tracked-file backup',
  stash: 'Dropped stash'
}

interface Props { repoPath: string; onClose: () => void }

const NOTHING_LOADED: RecoveryPage = { saved: [], recent: [], nextCursor: null }

export function RecoveryModal({ repoPath, onClose }: Props): React.JSX.Element {
  const [list, setList] = useState(NOTHING_LOADED)
  const [loading, setLoading] = useState(true)
  const [branchAt, setBranchAt] = useState<RecoveryEntry | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const { busy, error, setError, run } = useAsyncAction()
  const { busy: appBusy } = useAppStatus()
  const remoteOp = useRemoteOp()
  const blocked = busy || appBusy || Boolean(remoteOp)
  const confirm = useConfirm()
  const { createBranch } = useGitActions()
  const { afterGitMutation } = useSessionActions()
  const { inspectCommit } = useHistoryActions()

  useEffect(() => {
    let cancelled = false
    window.gitManager.git.recovery(repoPath).then(
      (page) => { if (!cancelled) { setList(page); setLoading(false) } },
      (err) => { if (!cancelled) { setError(toErrorMessage(err)); setLoading(false) } }
    )
    return () => { cancelled = true }
  }, [repoPath, setError])

  const reload = async (): Promise<void> =>
    setList(await window.gitManager.git.recovery(repoPath, { limit: recoveryReloadLimit(list) }))

  const showMore = async (before: string): Promise<void> => {
    const page = await window.gitManager.git.recovery(repoPath, { before })
    setList((current) => appendRecoveryPage(current, page))
  }

  const entryRow = (entry: RecoveryEntry, key: string): React.JSX.Element => <li key={key}>
    <div className="remote-config-description"><strong>{entry.label}</strong><div className="muted text-xs"><span className="sha">{entry.sha.slice(0, 7)}</span> · {entry.createdAt ? formatRelativeDate(entry.createdAt) : ''} · {entry.saved ? SAVED_KIND_LABELS[entry.kind] : 'HEAD history'}</div></div>
    <div className="row-inline">
      {entry.kind === 'commit' ? <>
        <Button disabled={blocked} onClick={() => setBranchAt(entry)}>Create branch</Button>
        <Button disabled={busy} onClick={() => { onClose(); void inspectCommit(entry.sha) }}>Show commit</Button>
      </> : <Button disabled={blocked} onClick={() => {
        const { title, message, done } = RESTORE_COPY[entry.kind === 'stash' ? 'stash' : 'worktree']
        void confirm({ title, message, confirmLabel: 'Restore' }).then((ok) => {
          if (ok) void run(async () => {
            try { await window.gitManager.git.restoreRecovery(repoPath, entry.id) } finally { await afterGitMutation({ history: 'tip' }) }
            setNotice('Restored tracked changes. The backup is still available.')
          })
        })
      }}>Restore changes</Button>}
      {entry.saved && <Button disabled={blocked} onClick={() => {
        void confirm({ title: 'Remove recovery backup', message: 'Remove this saved recovery backup? Work that exists only in this backup may become unrecoverable after Git garbage collection.', confirmLabel: 'Remove', danger: true }).then((ok) => {
          if (ok) void run(async () => { await window.gitManager.git.deleteRecovery(repoPath, entry.id); await reload() })
        })
      }}>Remove</Button>}
    </div>
  </li>

  return (
    <>
      <Modal title="Recovery" wide onClose={onClose} dismissible={!busy}
        footer={<div className="modal-actions"><Button disabled={busy} onClick={() => void run(reload)}>Refresh</Button><Button disabled={busy} onClick={onClose}>Close</Button></div>}
      >
        <p className="muted">Recover a commit by creating a branch at it. Restore a tracked-file backup or dropped stash after committing or stashing your current changes. Backups are kept for {RECOVERY_KEEP_DAYS} days, up to the newest {RECOVERY_KEEP_COUNT}, unless you remove them earlier.</p>
        {error && <Banner>{error}</Banner>}
        {notice && <Banner tone="info">{notice}</Banner>}
        {loading && <p className="muted">Loading recovery history…</p>}
        <ul className="repo-list recovery-list" aria-label="Saved backups and recent HEAD history">
          {list.saved.map((entry) => entryRow(entry, entry.id))}
          {list.nextCursor && <li><Button disabled={busy} onClick={() => { const before = list.nextCursor; if (before) void run(() => showMore(before)) }}>Show more backups</Button></li>}
          {list.recent.map((entry, index) => entryRow(entry, `${entry.id}:${index}`))}
        </ul>
        {!loading && list.saved.length === 0 && list.recent.length === 0 && <p className="muted">No recovery history yet.</p>}
        <p className="muted text-xs">Saved backups come first, then up to 100 recent HEAD entries. A backup made before a discard holds the discarded files only, with their staged and unstaged changes; one made before a hard reset holds all tracked changes. A dropped stash also holds its untracked files. Untracked files discarded from Changes are in the Trash.</p>
      </Modal>
      {branchAt && <CreateBranchModal initialCheckout={false} lead={<>Recover <span className="sha">{branchAt.sha.slice(0, 7)}</span> · {branchAt.label}</>} onClose={() => setBranchAt(null)} onCreate={async (name, checkout) => { await createBranch(name, checkout, branchAt.sha); await reload(); setNotice(`Recovered as ${name}.`) }} />}
    </>
  )
}
