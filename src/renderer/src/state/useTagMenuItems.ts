import { useCallback } from 'react'
import type { MenuItem } from '../components/ui'
import { confirmDeleteTag } from '../lib/copy'
import { useConfirm } from './ConfirmProvider'
import { useGitActions } from './GitActionsProvider'
import { useSession } from './RepoSessionProvider'

/** Push and delete a tag, for the menu of its commit and of its row in the sidebar. */
export function useTagMenuItems(): (tag: string, state: Pick<MenuItem, 'disabled' | 'reason'>) => MenuItem[] {
  const { activeRepo } = useSession()
  const { pushTag, deleteTag } = useGitActions()
  const confirm = useConfirm()
  const hasRemote = (activeRepo?.remotes.length ?? 0) > 0

  return useCallback(
    (tag, state) => {
      const remove = (onRemote: boolean): void => {
        void confirm(confirmDeleteTag(tag, onRemote)).then((ok) => {
          if (ok) void (onRemote ? pushTag(tag, true) : deleteTag(tag))
        })
      }
      const deleteHere: MenuItem = { label: `Delete tag ${tag}`, danger: true, ...state, onSelect: () => remove(false) }
      if (!hasRemote) return [deleteHere]
      return [
        { label: `Push tag ${tag}`, ...state, onSelect: () => void pushTag(tag, false) },
        deleteHere,
        { label: `Delete tag ${tag} on remote`, danger: true, ...state, onSelect: () => remove(true) }
      ]
    },
    [hasRemote, confirm, pushTag, deleteTag]
  )
}
