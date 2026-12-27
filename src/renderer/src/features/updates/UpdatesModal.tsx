import type React from 'react'
import type { UpdateStatus } from '@shared/ipc'
import { Banner, Button, Modal } from '../../components/ui'
import { useExternalTools } from '../../hooks/useExternalTools'
import { ReleaseNotes } from './ReleaseNotes'

interface Props {
  status: UpdateStatus | null
  onClose: () => void
  onCheck: () => void
}

export function UpdatesModal({ status, onClose, onCheck }: Props): React.JSX.Element {
  const { openLink } = useExternalTools()
  const releaseUrl = status?.releaseUrl ?? null
  return (
    <Modal
      title="Updates"
      onClose={onClose}
      footer={
        <div className="modal-actions">
          <Button onClick={onCheck}>Check now</Button>
          {releaseUrl ? (
            <Button variant="primary" onClick={() => openLink(releaseUrl)}>
              Open releases page
            </Button>
          ) : (
            <Button
              variant="primary"
              disabled={!status?.downloaded}
              onClick={() => void window.gitManager.updater.install()}
            >
              Restart & install
            </Button>
          )}
          <Button onClick={onClose}>Close</Button>
        </div>
      }
    >
      <p className="muted" style={{ margin: 0 }}>
        Checks public GitHub Releases on startup, every few hours while the app is open, and from Help → Check for Updates.
      </p>
      <div className="stack">
        <div>Checking: {status?.checking ? 'yes' : 'no'}</div>
        {releaseUrl ? (
          <div>Version {status?.version} is available. Download it from the releases page and replace the app.</div>
        ) : (
          <>
            <div>Available: {status?.available ? `yes (${status.version})` : 'no'}</div>
            <div>Downloaded: {status?.downloaded ? 'yes' : 'no'}</div>
            <div>Progress: {status?.progress != null ? `${status.progress.toFixed(0)}%` : '—'}</div>
          </>
        )}
        {status?.releaseNotes && <ReleaseNotes notes={status.releaseNotes} />}
        {status?.error && <Banner>{status.error}</Banner>}
      </div>
    </Modal>
  )
}
