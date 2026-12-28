import { useMemo, useState } from 'react'
import type React from 'react'
import type { BranchInfo, RemoteBranchInfo } from '@shared/ipc'
import { Banner, Button, Field, Modal, Select } from '../../components/ui'
import { lastFetchedNote } from '../../lib/copy'
import { useAsyncAction } from '../../lib/useAsyncAction'

interface Props {
  title: string
  confirmVerb: string
  description: string
  branches: BranchInfo[]
  remoteBranches: RemoteBranchInfo[]
  onClose: () => void
  /** Gets a ref that names the picked branch, also where a local one is named like a remote one. */
  onPick: (ref: string) => Promise<void>
}

interface Option {
  ref: string
  name: string
  onRemote: boolean
}

/** Picks the branch to merge or rebase onto. The dialog is the confirmation, so it says what a remote branch means. */
export function BranchPickModal({
  title,
  confirmVerb,
  description,
  branches,
  remoteBranches,
  onClose,
  onPick
}: Props): React.JSX.Element {
  const [local, remote] = useMemo((): [Option[], Option[]] => {
    const names = new Set(branches.map((b) => b.name))
    return [
      branches.filter((b) => !b.current).map(({ name }) => ({ ref: name, name, onRemote: false })),
      // Git would take a local branch of the same name.
      remoteBranches.map(({ name }) => ({ ref: names.has(name) ? `refs/remotes/${name}` : name, name, onRemote: true }))
    ]
  }, [branches, remoteBranches])
  const [selected, setSelected] = useState((local[0] ?? remote[0])?.ref ?? '')
  const picked = [...local, ...remote].find((option) => option.ref === selected)
  const { busy, error, setError, run } = useAsyncAction()

  const submit = (): void => {
    if (!picked) {
      setError('Select a branch')
      return
    }
    void run(async () => {
      await onPick(picked.ref)
      onClose()
    })
  }

  return (
    <Modal
      title={title}
      onClose={onClose}
      footer={
        <div className="modal-actions">
          <Button onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button
            variant="primary"
            disabled={busy || !picked}
            onClick={submit}
          >
            {busy ? 'Working' : confirmVerb}
          </Button>
        </div>
      }
    >
      <p className="muted" style={{ margin: 0 }}>
        {description}
      </p>
      {error && <Banner>{error}</Banner>}
      {local.length + remote.length === 0 ? (
        <p className="muted">No other branches available.</p>
      ) : (
        <Field label="Branch">
          <Select className="w-full" value={selected} onChange={(e) => setSelected(e.target.value)}>
            <BranchOptions label="Local branches" options={local} />
            <BranchOptions label="Remote branches" options={remote} />
          </Select>
        </Field>
      )}
      {picked?.onRemote && (
        <p className="muted" role="status" style={{ margin: 0 }}>
          {lastFetchedNote(picked.name)}
        </p>
      )}
    </Modal>
  )
}

function BranchOptions({ label, options }: { label: string; options: Option[] }): React.JSX.Element | null {
  if (options.length === 0) return null
  return (
    <optgroup label={label}>
      {options.map(({ ref, name }) => (
        <option key={ref} value={ref}>
          {name}
        </option>
      ))}
    </optgroup>
  )
}
