import { useState } from 'react'
import type React from 'react'
import type { BranchInfo } from '@shared/ipc'
import { Banner, Button, ErrorText, Field, Input, Modal } from '../../components/ui'
import { submitOnEnter } from '../../lib/submit-on-enter'
import { useAsyncAction } from '../../lib/useAsyncAction'

interface Props {
  branch: Pick<BranchInfo, 'name'>
  /** The branch it tracks on a remote. */
  upstream: { remote: string; branch: string } | null
  onClose: () => void
  /** Throws, for the dialog to show. */
  onRename: (newName: string) => Promise<void>
}

export function RenameBranchModal({ branch, upstream, onClose, onRename }: Props): React.JSX.Element {
  const [name, setName] = useState(branch.name)
  // As it was on opening: the old name is gone from the list a moment before the dialog closes.
  const [tracked] = useState(upstream)
  const { busy, error, run } = useAsyncAction()
  const newName = name.trim()
  const ready = !busy && newName !== '' && newName !== branch.name

  const submit = (): void => {
    if (!ready) return
    void run(async () => {
      await onRename(newName)
      onClose()
    })
  }

  return (
    <Modal
      title="Rename branch"
      onClose={onClose}
      dismissible={!busy}
      onDialogKeyDown={submitOnEnter(submit)}
      footer={
        <div className="modal-actions">
          <Button onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button variant="primary" disabled={!ready} onClick={submit}>
            {busy ? 'Renaming' : 'Rename'}
          </Button>
        </div>
      }
    >
      {error && <Banner><ErrorText message={error} /></Banner>}
      <Field label="Name">
        <Input
          className="w-full"
          value={name}
          onChange={(e) => setName(e.target.value)}
          onFocus={(e) => e.target.select()}
          autoFocus
        />
      </Field>
      {tracked && (
        <p className="muted text-sm rename-upstream">
          The branch on {tracked.remote} keeps its name, {tracked.branch}. This branch will still track it.
        </p>
      )}
    </Modal>
  )
}
