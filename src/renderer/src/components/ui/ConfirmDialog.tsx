import { useState } from 'react'
import type React from 'react'
import { dialogKey } from '../../lib/submit-on-enter'
import { enterInConfirmation } from '../../logic/dialog-enter'
import { Banner } from './Banner'
import { Button } from './Button'
import { Modal } from './Modal'

interface ConfirmDialogProps {
  title: string
  message: string
  confirmLabel?: string
  /** Overrides confirmLabel while the optional checkbox is checked. */
  confirmLabelChecked?: string
  cancelLabel?: string
  /** Optional extra choice shown under the message. */
  checkboxLabel?: string
  /** Use danger styling for destructive confirms. */
  danger?: boolean
  /** A second action next to the confirming one. */
  alternative?: { label: string; danger?: boolean }
  onAlternative?: () => void
  busy?: boolean
  error?: string | null
  onConfirm: (options: { checked: boolean }) => void
  onCancel: () => void
}

export function ConfirmDialog({
  title,
  message,
  confirmLabel = 'Confirm',
  confirmLabelChecked,
  cancelLabel = 'Cancel',
  checkboxLabel,
  danger = false,
  alternative,
  onAlternative,
  busy = false,
  error = null,
  onConfirm,
  onCancel
}: ConfirmDialogProps): React.JSX.Element {
  const [checked, setChecked] = useState(false)
  const actionLabel = checked && confirmLabelChecked ? confirmLabelChecked : confirmLabel
  const destructive = danger || checked

  const onEnter = (e: React.KeyboardEvent<HTMLDivElement>): void => {
    const action = enterInConfirmation(dialogKey(e), e.target as HTMLElement, destructive)
    if (action === 'leave') return
    e.preventDefault()
    if (action === 'confirm' && !busy) onConfirm({ checked })
  }

  return (
    <Modal
      title={title}
      onClose={busy ? () => undefined : onCancel}
      className="confirm-dialog"
      onDialogKeyDown={onEnter}
      footer={
        <div className="modal-actions">
          <Button disabled={busy} onClick={onCancel}>
            {cancelLabel}
          </Button>
          {alternative && (
            <Button variant={alternative.danger ? 'danger' : 'default'} disabled={busy} onClick={onAlternative}>
              {alternative.label}
            </Button>
          )}
          <Button
            variant={destructive ? 'danger' : 'primary'}
            // A destructive confirmation opens on its first control instead: Cancel, or the extra choice.
            autoFocus={!danger}
            disabled={busy}
            onClick={() => onConfirm({ checked })}
          >
            {busy ? 'Working' : actionLabel}
          </Button>
        </div>
      }
    >
      <p className="confirm-dialog-message">{message}</p>
      {checkboxLabel && (
        <label className="confirm-dialog-check">
          <input
            type="checkbox"
            checked={checked}
            disabled={busy}
            onChange={(e) => setChecked(e.target.checked)}
          />
          <span>{checkboxLabel}</span>
        </label>
      )}
      {error && <Banner className="danger">{error}</Banner>}
    </Modal>
  )
}
