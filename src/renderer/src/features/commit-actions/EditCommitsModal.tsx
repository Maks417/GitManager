import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type React from 'react'
import { CornerLeftUp, GripVertical } from 'lucide-react'
import type { Commit, EditableCommits, EditCommitsRequest } from '@shared/ipc'
import { changesNothing, EDIT_ACTIONS, editProblem, type EditAction } from '@shared/edit-commits'
import { shortcutText } from '@shared/shortcuts'
import { Badge, Banner, Button, ContextMenu, isMenuKey, menuPointFor, Modal, Select, Textarea, type MenuItem } from '../../components/ui'
import { useRovingList } from '../../hooks/useRovingList'
import { confirmDiscardCommitEdits, editingPushedCommits, RECOVERY_NOTE } from '../../lib/copy'
import { toErrorMessage } from '../../lib/errors'
import { formatRelativeDate } from '../../lib/format'
import { IS_MAC } from '../../lib/platform'
import { useAsyncAction } from '../../lib/useAsyncAction'
import {
  ACTION_LABELS,
  actionForKey,
  editSteps,
  editSummary,
  messageBoxes,
  moveRow,
  type EditedMessages,
  type EditRow,
  type MessageBox
} from '../../logic/edit-commits'
import { useConfirm } from '../../state/ConfirmProvider'

interface Props {
  /** The oldest commit to edit. */
  commit: Commit
  repoPath: string
  onClose: () => void
  /** Throws when nothing was started, for the dialog to show. */
  onEdit: (request: Omit<EditCommitsRequest, 'repoPath'>) => Promise<void>
}

const NO_ROWS: readonly EditRow[] = []

/** Reorder, squash, fix up, reword and drop the commits from `commit` up to HEAD. */
export function EditCommitsModal({ commit, repoPath, onClose, onEdit }: Props): React.JSX.Element {
  const [range, setRange] = useState<EditableCommits | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [rows, setRows] = useState(NO_ROWS)
  const [edited, setEdited] = useState<EditedMessages>({})
  const [menu, setMenu] = useState<{ sha: string; x: number; y: number } | null>(null)
  const [dragged, setDragged] = useState<string | null>(null)
  const [dropAt, setDropAt] = useState<{ sha: string; below: boolean } | null>(null)
  const [announcement, setAnnouncement] = useState('')
  const listRef = useRef<HTMLUListElement>(null)
  /** The row to focus once the list shows its new order: moving it in the page takes focus away. */
  const focusNext = useRef<string | null>(null)
  const { busy, error, run } = useAsyncAction()
  const confirm = useConfirm()

  useEffect(() => {
    let cancelled = false
    window.gitManager.git.editableCommits(repoPath, commit.sha).then(
      (loaded) => {
        if (cancelled) return
        setRange(loaded)
        setRows(loaded.commits.map((item) => ({ commit: item, action: 'keep' as const })))
        focusNext.current = loaded.commits[0]?.sha ?? null
      },
      (err: unknown) => {
        if (!cancelled) setLoadError(toErrorMessage(err))
      }
    )
    return () => {
      cancelled = true
    }
  }, [repoPath, commit.sha])

  const rowElement = (sha: string): HTMLElement | null =>
    listRef.current?.querySelector<HTMLElement>(`[data-edit-commit="${sha}"]`) ?? null

  useLayoutEffect(() => {
    if (!focusNext.current) return
    rowElement(focusNext.current)?.focus()
    focusNext.current = null
  }, [rows])

  const original = range?.commits
  const boxes = useMemo(() => messageBoxes(rows, edited), [rows, edited])
  const boxAfter = new Map(boxes.map((box) => [box.after, box]))
  const steps = useMemo(() => editSteps(rows, edited), [rows, edited])
  const unchanged = !original || changesNothing(steps, original)
  const problem = rows.length > 0 ? editProblem(steps) : null
  const pushed = original?.filter((item) => item.onRemote).length ?? 0
  const drops = rows.some((row) => row.action === 'drop')

  const setAction = (sha: string, action: EditAction): void =>
    setRows((current) => current.map((row) => (row.commit.sha === sha ? { ...row, action } : row)))

  const move = (from: number, to: number): void => {
    const moved = moveRow(rows, from, to)
    if (moved === rows) return
    focusNext.current = rows[from]!.commit.sha
    setRows(moved)
    setAnnouncement(`Moved to position ${to + 1} of ${rows.length}`)
  }

  const roving = useRovingList(rows.length, 0, (index) => {
    // Enter goes on to what can be typed for the commit, or to its action.
    const sha = rows[index]!.commit.sha
    const field =
      listRef.current?.querySelector<HTMLElement>(`[data-message-after="${sha}"] textarea`) ??
      rowElement(sha)?.querySelector<HTMLElement>('select')
    field?.focus()
  })

  const onRowKeyDown = (e: React.KeyboardEvent<HTMLElement>, index: number): void => {
    if (e.target !== e.currentTarget || busy) return
    const { sha } = rows[index]!.commit
    if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      e.preventDefault()
      e.stopPropagation()
      move(index, index + (e.key === 'ArrowUp' ? -1 : 1))
      return
    }
    if (isMenuKey(e)) {
      e.preventDefault()
      setMenu({ sha, ...menuPointFor(e.currentTarget) })
      return
    }
    const action = actionForKey(e)
    if (!action) return
    e.preventDefault()
    setAction(sha, action)
  }

  const dropOn = (sha: string, below: boolean): void => {
    const from = rows.findIndex((row) => row.commit.sha === dragged)
    const target = rows.findIndex((row) => row.commit.sha === sha) + (below ? 1 : 0)
    setDragged(null)
    setDropAt(null)
    if (from >= 0) move(from, target > from ? target - 1 : target)
  }

  const menuIndex = rows.findIndex((row) => row.commit.sha === menu?.sha)

  const close = (): void => {
    if (busy) return
    if (Object.keys(edited).length === 0) onClose()
    else void confirm(confirmDiscardCommitEdits).then((ok) => { if (ok) onClose() })
  }

  const start = (): void => {
    if (!range) return
    void run(async () => {
      await onEdit({ from: commit.sha, headSha: range.headSha, steps })
      onClose()
    })
  }

  const messageBox = (box: MessageBox): React.JSX.Element => (
    <li className="edit-commit-message" data-message-after={box.after}>
      <label>
        <span className="field-label">
          {box.size > 1 ? `Message of the ${box.size} commits combined` : `New message of ${box.base.shortSha}`}
        </span>
        <Textarea
          value={box.text}
          disabled={busy}
          rows={Math.min(8, Math.max(3, box.text.split('\n').length))}
          onChange={(e) => {
            const { value } = e.target
            setEdited((current) => ({ ...current, [box.base.sha]: value }))
          }}
        />
      </label>
      {box.text !== box.proposal && (
        <Button
          variant="ghost"
          disabled={busy}
          onClick={() => setEdited(({ [box.base.sha]: _dropped, ...rest }) => rest)}
        >
          {box.size > 1 ? 'Use the messages of the commits' : 'Use the old message'}
        </Button>
      )}
    </li>
  )

  return (
    <Modal
      title={range ? `Edit commits of ${range.branch}` : 'Edit commits'}
      className="edit-commits-dialog"
      onClose={close}
      footer={
        <div className="modal-actions">
          <Button onClick={close} disabled={busy}>
            Cancel
          </Button>
          <Button
            variant={drops ? 'danger' : 'primary'}
            disabled={busy || unchanged || problem !== null || range.blockedByChanges}
            onClick={start}
          >
            {busy ? 'Rebasing' : 'Start rebase'}
          </Button>
        </div>
      }
    >
      {loadError && <Banner>{loadError}</Banner>}
      {!range && !loadError && <p className="muted edit-commits-note">Loading commits…</p>}
      {range && (
        <>
          <p className="muted edit-commits-note">
            Oldest commit first, newest last. Squash and Fixup combine a commit with the one above it: Squash lets you
            edit the message, Fixup keeps the one above. On a row, press K, R, S, F or D for its action, and{' '}
            {shortcutText('edit-commits-move', IS_MAC)} to move it.
          </p>
          {error && <Banner>{error}</Banner>}
          {range.blockedByChanges && (
            <Banner tone="warning">Commit or stash your changes first: Git does not rebase over them.</Banner>
          )}
          <ul className="edit-commits-list" aria-label="Commits, oldest first" ref={listRef} onKeyDown={roving.onKeyDown}>
            {rows.map(({ commit: item, action }, index) => {
              const subject = item.message.split('\n')[0] || '(no message)'
              const box = boxAfter.get(item.sha)
              const joins = action === 'squash' || action === 'fixup'
              const drop = dropAt?.sha === item.sha && dragged !== item.sha ? (dropAt.below ? ' drop-below' : ' drop-above') : ''
              return (
                <Fragment key={item.sha}>
                  <li
                    {...roving.rowProps(index)}
                    data-edit-commit={item.sha}
                    className={`edit-commit-row edit-${action}${dragged === item.sha ? ' dragging' : ''}${drop}`}
                    draggable={!busy}
                    onKeyDown={(e) => onRowKeyDown(e, index)}
                    onContextMenu={(e) => {
                      e.preventDefault()
                      if (!busy) setMenu({ sha: item.sha, x: e.clientX, y: e.clientY })
                    }}
                    onDragStart={(e) => {
                      e.dataTransfer.effectAllowed = 'move'
                      e.dataTransfer.setData('text/plain', item.shortSha)
                      setDragged(item.sha)
                    }}
                    onDragOver={(e) => {
                      if (!dragged) return
                      e.preventDefault()
                      e.dataTransfer.dropEffect = 'move'
                      const { top, height } = e.currentTarget.getBoundingClientRect()
                      const below = e.clientY > top + height / 2
                      if (dropAt?.sha !== item.sha || dropAt.below !== below) setDropAt({ sha: item.sha, below })
                    }}
                    onDrop={(e) => {
                      if (!dragged) return
                      e.preventDefault()
                      dropOn(item.sha, dropAt?.sha === item.sha && dropAt.below)
                    }}
                    onDragEnd={() => {
                      setDragged(null)
                      setDropAt(null)
                    }}
                  >
                    <GripVertical className="edit-commit-grip" size={14} aria-hidden />
                    <Select
                      aria-label={`Action for ${item.shortSha}`}
                      tabIndex={-1}
                      value={action}
                      disabled={busy}
                      onChange={(e) => setAction(item.sha, e.target.value as EditAction)}
                    >
                      {EDIT_ACTIONS.map((value) => (
                        <option key={value} value={value}>
                          {ACTION_LABELS[value]}
                        </option>
                      ))}
                    </Select>
                    {joins && <CornerLeftUp className="edit-commit-joins" size={14} aria-hidden />}
                    <span className="sha">{item.shortSha}</span>
                    <span className="edit-commit-subject" title={subject}>
                      {subject}
                    </span>
                    {item.onRemote && <Badge title="Already on a remote">pushed</Badge>}
                    <span className="muted text-xs edit-commit-author" title={item.authorName}>{item.authorName}</span>
                    <span className="muted text-xs edit-commit-date">{formatRelativeDate(item.authoredAt)}</span>
                  </li>
                  {box && messageBox(box)}
                </Fragment>
              )
            })}
          </ul>
          <span className="sr-only" role="status">{announcement}</span>
          {pushed > 0 && <Banner tone="warning">{editingPushedCommits(pushed, rows.length)}</Banner>}
          <div className="edit-commits-summary" aria-live="polite">
            {problem ? (
              <p className="edit-commits-problem">{problem}</p>
            ) : unchanged ? (
              <p className="muted">Nothing to change yet.</p>
            ) : (
              <p>
                {editSummary(rows, range.commits)} <span className="muted">{RECOVERY_NOTE}</span>
              </p>
            )}
          </div>
        </>
      )}
      {menu && menuIndex >= 0 && (
        <RowMenu
          point={menu}
          row={rows[menuIndex]!}
          first={menuIndex === 0}
          last={menuIndex === rows.length - 1}
          onAction={(action) => setAction(menu.sha, action)}
          onMove={(by) => move(menuIndex, menuIndex + by)}
          onClose={() => setMenu(null)}
        />
      )}
    </Modal>
  )
}

interface RowMenuProps {
  point: { x: number; y: number }
  row: EditRow
  first: boolean
  last: boolean
  onAction: (action: EditAction) => void
  onMove: (by: 1 | -1) => void
  onClose: () => void
}

function RowMenu({ point, row, first, last, onAction, onMove, onClose }: RowMenuProps): React.JSX.Element {
  const items: MenuItem[] = [
    ...EDIT_ACTIONS.map((action) => ({
      label: ACTION_LABELS[action],
      danger: action === 'drop',
      disabled: row.action === action,
      onSelect: () => onAction(action)
    })),
    { label: 'Move up', separatorBefore: true, disabled: first, onSelect: () => onMove(-1) },
    { label: 'Move down', disabled: last, onSelect: () => onMove(1) }
  ]
  return <ContextMenu x={point.x} y={point.y} ariaLabel={`Actions for ${row.commit.shortSha}`} items={items} onClose={onClose} />
}
