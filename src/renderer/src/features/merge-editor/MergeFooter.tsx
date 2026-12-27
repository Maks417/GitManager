import type React from 'react'
import type { ConflictFile, ConflictSide } from '@shared/ipc'
import { Button } from '../../components/ui'
import { SAVE_KEYS } from '../../lib/platform'

function takeSideLabel(file: ConflictFile | undefined, side: ConflictSide): string {
  const present = side === 'ours' ? file?.hasOurs : file?.hasTheirs
  return present ? `Take ${side} (whole file)` : `Take ${side} (delete file)`
}

interface MergeFooterProps {
  activeFile: ConflictFile | undefined
  canTakeSide: boolean
  canSave: boolean
  onTakeSide: (side: ConflictSide) => void
  onClose: () => void
  onSave: () => void
}

/** Take a whole side, close, or save the result. */
export function MergeFooter({
  activeFile,
  canTakeSide,
  canSave,
  onTakeSide,
  onClose,
  onSave
}: MergeFooterProps): React.JSX.Element {
  return (
    <div className="modal-actions">
      <Button disabled={!canTakeSide} onClick={() => onTakeSide('ours')}>
        {takeSideLabel(activeFile, 'ours')}
      </Button>
      <Button disabled={!canTakeSide} onClick={() => onTakeSide('theirs')}>
        {takeSideLabel(activeFile, 'theirs')}
      </Button>
      <div className="spacer" />
      <Button onClick={onClose}>Close</Button>
      <Button
        variant="primary"
        hint={`Save and stage the result (${SAVE_KEYS})`}
        className="has-hint-above has-hint-end"
        disabled={!canSave}
        onClick={onSave}
      >
        Save &amp; stage
      </Button>
    </div>
  )
}
