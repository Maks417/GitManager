import { useState } from 'react'
import type React from 'react'
import type { StashOptions } from '@shared/ipc'
import { Banner, Button, Field, Input, Modal } from '../../components/ui'
import { submitOnEnter } from '../../lib/submit-on-enter'
import { useAsyncAction } from '../../lib/useAsyncAction'

interface Props {
  /** Some changes are staged and some are not: only then does keeping the staged ones make a difference. */
  canKeepStaged: boolean
  onClose: () => void
  /** Stashes and closes the dialog; its error stays here, with what was typed. */
  onStash: (message: string, options: StashOptions) => Promise<void>
}

/** Stash with a message, and choose what goes in. The stash button beside it does it at once with the defaults. */
export function StashModal({ canKeepStaged, onClose, onStash }: Props): React.JSX.Element {
  const [message, setMessage] = useState('')
  const [includeUntracked, setIncludeUntracked] = useState(true)
  const [keepStaged, setKeepStaged] = useState(false)
  const { busy, error, run } = useAsyncAction()

  const submit = (): void => {
    if (busy) return
    void run(() => onStash(message.trim(), { includeUntracked, keepStaged: canKeepStaged && keepStaged }))
  }

  return (
    <Modal
      title="Stash changes"
      className="stash-modal"
      onClose={onClose}
      dismissible={!busy}
      onDialogKeyDown={submitOnEnter(submit)}
      footer={
        <div className="modal-actions">
          <Button onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button variant="primary" disabled={busy} onClick={submit}>
            {busy ? 'Stashing' : 'Stash'}
          </Button>
        </div>
      }
    >
      {error && <Banner>{error}</Banner>}
      <Field label="Message (optional)">
        <Input
          className="w-full"
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          placeholder="What these changes are"
          autoFocus
        />
      </Field>
      <div className="stash-options">
        <label className="row-inline text-sm">
          <input type="checkbox" checked={includeUntracked} onChange={(e) => setIncludeUntracked(e.target.checked)} />
          Include untracked files
        </label>
        {canKeepStaged && (
          <>
            <label className="row-inline text-sm">
              <input type="checkbox" checked={keepStaged} onChange={(e) => setKeepStaged(e.target.checked)} />
              Keep staged changes
            </label>
            {keepStaged && (
              <p className="muted text-xs stash-options-note">
                Staged changes stay as they are. The stash holds a copy of them too, so commit them before you apply it.
              </p>
            )}
          </>
        )}
      </div>
    </Modal>
  )
}
