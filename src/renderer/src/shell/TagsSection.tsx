import { useEffect, useMemo, useRef, useState } from 'react'
import type React from 'react'
import { ChevronDown, ChevronRight, Ellipsis, Locate } from 'lucide-react'
import type { TagInfo } from '@shared/ipc'
import { ContextMenu, IconButton, isMenuKey, menuPointFor, type MenuItem } from '../components/ui'
import { CreateBranchModal } from '../features/branches/CreateBranchModal'
import { CompareModal } from '../features/comparison/CompareModal'
import { confirmCheckoutCommit, GIT_ACTION_RUNNING, gitActionRunning, TAG_WITHOUT_COMMIT } from '../lib/copy'
import { toErrorMessage } from '../lib/errors'
import { formatRelativeDate } from '../lib/format'
import type { BranchFolderState } from '../logic/branch-folders'
import { buildBranchRows, filterBranchNames, type BranchLeafRow, type BranchRow } from '../logic/branch-tree'
import { errorSource } from '../logic/error-queue'
import { describeTag, sortTags, TAG_ROWS } from '../logic/tag-list'
import { useAppStatus, useAppStatusActions } from '../state/AppStatusProvider'
import { useConfirm } from '../state/ConfirmProvider'
import { useDialogActions } from '../state/DialogsProvider'
import { useGitActions, useRemoteOp } from '../state/GitActionsProvider'
import { useHistoryActions, useHistoryState } from '../state/HistoryProvider'
import { useLayoutPrefsState } from '../state/LayoutProvider'
import { useActiveRepo, useSession } from '../state/RepoSessionProvider'
import { useTagMenuItems } from '../state/useTagMenuItems'
import { BranchLabel, BranchTreeList, FilterCount, FilterNote, type BranchRowView } from './BranchTreeList'

type TagDialog = { kind: 'branch' | 'compare'; tag: string; sha: string; headSha: string | null }

const NO_ROWS: { rows: BranchRow[]; total: number } = { rows: [], total: 0 }

interface TagMenuProps {
  tag: TagInfo
  x: number
  y: number
  onShow: () => void
  onDialog: (dialog: TagDialog) => void
  onClose: () => void
}

/** The actions on one tag. Apart from the section, so that only an open menu follows the history. */
function TagMenu({ tag, x, y, onShow, onDialog, onClose }: TagMenuProps): React.JSX.Element {
  const { busy } = useAppStatus()
  const { copyText } = useAppStatusActions()
  const { path: repoPath } = useActiveRepo()
  const { headSha } = useHistoryState()
  const { checkoutBranch } = useGitActions()
  const { openWorktreeDialog } = useDialogActions()
  const confirm = useConfirm()
  const tagItems = useTagMenuItems()
  const blocked = Boolean(useRemoteOp()) || busy
  const { name, sha } = tag

  /** Off, with the reason, for the first of these that holds. */
  const off = (...reasons: (string | false)[]): Pick<MenuItem, 'disabled' | 'reason'> => {
    const reason = reasons.find((text) => text !== false)
    return reason ? { disabled: true, reason } : {}
  }
  const running = blocked && GIT_ACTION_RUNNING
  const noCommit = !sha && TAG_WITHOUT_COMMIT
  const onCommit = (then: (sha: string) => void) => (): void => {
    if (sha) then(sha)
  }

  const items: MenuItem[] = [
    { label: 'Show in history', ...off(noCommit, busy && GIT_ACTION_RUNNING), onSelect: onShow },
    {
      label: 'Compare with HEAD',
      ...off(noCommit, !headSha && 'There is no commit to compare with yet.'),
      onSelect: onCommit((at) => onDialog({ kind: 'compare', tag: name, sha: at, headSha }))
    },
    {
      label: 'Check out this tag',
      separatorBefore: true,
      ...off(noCommit, running, sha === headSha && 'HEAD is on this commit already.'),
      onSelect: onCommit((at) => {
        void confirm(confirmCheckoutCommit(name)).then((ok) => {
          // By commit: a branch may have the tag's name, and Git would take that.
          if (ok) void checkoutBranch(at)
        })
      })
    },
    { label: 'New branch here', ...off(noCommit, running), onSelect: onCommit((at) => onDialog({ kind: 'branch', tag: name, sha: at, headSha })) },
    {
      label: 'New worktree here…',
      ...off(noCommit, running),
      onSelect: onCommit((at) => openWorktreeDialog({ repoPath, source: { kind: 'commit', sha: at, label: name } }))
    },
    ...tagItems(name, off(running)).map((item, index) => ({ ...item, separatorBefore: index === 0 })),
    { label: 'Copy name', separatorBefore: true, onSelect: () => copyText(name, 'Tag name copied') }
  ]

  return <ContextMenu x={x} y={y} items={items} ariaLabel={`Actions for tag ${name}`} onClose={onClose} />
}

interface TagsSectionProps {
  /** The sidebar's filter, which narrows this list as it does the branches. */
  filter: string
  folders: BranchFolderState
  onToggleFolder: (key: string, open: boolean) => void
}

/**
 * The tags of the active repository, newest first and in folders like the branches: show one in History, or act
 * on it. The tags load once the section is open or filtered. A long list renders its first rows and grows on request.
 */
export function TagsSection({ filter, folders, onToggleFolder }: TagsSectionProps): React.JSX.Element {
  const { busy } = useAppStatus()
  const { setError } = useAppStatusActions()
  const repoPath = useActiveRepo().path
  const { tagSummary } = useSession()
  const { tagsExpanded, toggleTags } = useLayoutPrefsState()
  const { createBranch } = useGitActions()
  const { revealTag } = useHistoryActions()
  const [menu, setMenu] = useState<{ name: string; x: number; y: number } | null>(null)
  const [dialog, setDialog] = useState<TagDialog | null>(null)
  const [limit, setLimit] = useState(TAG_ROWS)
  /** The first row the last "Show more" added, to focus once it is there. */
  const focusNext = useRef<{ list: Element | null; row: number } | null>(null)

  const [tags, setTags] = useState<TagInfo[] | null>(null)

  const filtering = filter.trim() !== ''
  const shown = filtering || tagsExpanded
  const fingerprint = tagSummary?.fingerprint
  // Loaded while shown, and again whenever a tag was added, moved or deleted. The old list stays meanwhile.
  useEffect(() => {
    if (!shown || fingerprint === undefined) return
    let live = true
    const source = errorSource('tags', repoPath)
    window.gitManager.repo.tags(repoPath).then(
      (loaded) => {
        if (!live) return
        setTags(loaded)
        setError(null, source)
      },
      (err: unknown) => {
        if (live) setError(toErrorMessage(err), source)
      }
    )
    return () => {
      live = false
    }
  }, [shown, repoPath, fingerprint, setError])
  // Nothing is sorted or grouped for a closed section: it may hold thousands of tags nobody looks at.
  const sorted = useMemo(() => (shown && tags ? sortTags(tags) : []), [shown, tags])
  const byName = useMemo(() => new Map(sorted.map((tag) => [tag.name, tag])), [sorted])
  const view = useMemo(() => {
    if (sorted.length === 0) return NO_ROWS
    const names = sorted.map((tag) => tag.name)
    if (filtering) return filterBranchNames(filter, names)
    return { rows: buildBranchRows(names, (key) => folders[`tag:${key}`] ?? false), total: names.length }
  }, [sorted, filtering, filter, folders])
  const rows = filtering ? view.rows : view.rows.slice(0, limit)
  const hiddenRows = view.rows.length - rows.length

  useEffect(() => {
    const next = focusNext.current
    focusNext.current = null
    next?.list?.querySelectorAll<HTMLElement>('[data-roving-row]')[next.row]?.focus()
  }, [limit])

  /** A row cannot look disabled as a button does, so a double-click or Enter that has to wait says so. */
  const show = (name: string): void => {
    const sha = byName.get(name)?.sha
    if (!sha) setError(`${name}: ${TAG_WITHOUT_COMMIT}`)
    else if (busy) setError(gitActionRunning(`Could not show ${name}`))
    else void revealTag(name, sha)
  }

  const renderTag = (row: BranchLeafRow): BranchRowView => {
    const tag = byName.get(row.name)
    return {
      props: {
        title: tag ? `${describeTag(tag)}\nDouble-click or press Enter to show it in History` : row.name,
        onDoubleClick: () => show(row.name),
        onContextMenu: (e) => {
          e.preventDefault()
          e.currentTarget.focus({ preventScroll: true })
          setMenu({ name: row.name, x: e.clientX, y: e.clientY })
        },
        onKeyDown: (e) => {
          if (!isMenuKey(e)) return
          e.preventDefault()
          e.stopPropagation()
          setMenu({ name: row.name, ...menuPointFor(e.currentTarget) })
        }
      },
      content: <>
        <BranchLabel row={row} />
        <div className="tag-row-meta">
          <div className="muted text-xs cell-ellipsis">
            {[tag?.annotated && 'annotated', tag?.date != null && formatRelativeDate(new Date(tag.date * 1000).toISOString())].filter(Boolean).join(' · ')}
          </div>
          <div
            className="branch-row-actions"
            onClick={(e) => e.stopPropagation()}
            onDoubleClick={(e) => {
              if (e.target instanceof Element && e.target.closest('button')) e.stopPropagation()
            }}
          >
            <IconButton label={`Show ${row.name} in history`} hint="Show in history" disabled={busy || !tag?.sha} onClick={() => show(row.name)}>
              <Locate size={14} strokeWidth={1.75} />
            </IconButton>
            <IconButton label={`Actions for tag ${row.name}`} hint="Tag actions" aria-haspopup="menu" aria-expanded={menu?.name === row.name} onClick={(e) => setMenu({ name: row.name, ...menuPointFor(e.currentTarget) })}>
              <Ellipsis size={16} strokeWidth={1.75} />
            </IconButton>
          </div>
        </div>
      </>
    }
  }

  const menuTag = menu ? byName.get(menu.name) : undefined
  const footer = !tags ? (
    <li className="muted text-xs branch-list-note">Loading tags…</li>
  ) : filtering ? (
    <FilterNote shown={rows.length} total={view.total} what="tags" />
  ) : hiddenRows > 0 ? (
    <li role="none" className="tag-list-more">
      <button
        type="button"
        className="link-btn text-xs"
        onClick={(e) => {
          focusNext.current = { list: e.currentTarget.closest('ul'), row: limit }
          setLimit(limit + TAG_ROWS)
        }}
      >
        Show {Math.min(TAG_ROWS, hiddenRows).toLocaleString()} more of {view.rows.length.toLocaleString()}
      </button>
    </li>
  ) : (
    tags.length === 0 && <li className="muted text-xs branch-list-note">No tags. Add one from the menu of a commit in History.</li>
  )

  return (
    <>
      {menu && menuTag && (
        <TagMenu tag={menuTag} x={menu.x} y={menu.y} onShow={() => show(menuTag.name)} onDialog={setDialog} onClose={() => setMenu(null)} />
      )}
      {dialog?.kind === 'branch' && (
        <CreateBranchModal
          lead={<>At tag {dialog.tag}, <span className="sha">{dialog.sha.slice(0, 7)}</span></>}
          onClose={() => setDialog(null)}
          onCreate={(name, checkout) => createBranch(name, checkout, dialog.sha)}
        />
      )}
      {dialog?.kind === 'compare' && (
        <CompareModal repoPath={repoPath} refs={[]} initialBase={dialog.sha} initialTarget={dialog.headSha ?? 'HEAD'} snapshots onClose={() => setDialog(null)} />
      )}
      <div className="panel-disclosure-row">
        <button type="button" className="panel-title panel-disclosure" aria-expanded={shown} disabled={filtering} title={filtering ? 'Clear the filter to collapse' : undefined} onClick={toggleTags}>
          <span>
            Tags{' '}
            {filtering ? <FilterCount total={view.total} all={tags?.length ?? tagSummary?.count ?? 0} /> : tagSummary && tagSummary.count > 0 ? <span className="branch-filter-count">{tagSummary.count.toLocaleString()}</span> : null}
          </span>
          <span className="muted">{shown ? <ChevronDown size={14} /> : <ChevronRight size={14} />}</span>
        </button>
      </div>
      {shown && (
        <BranchTreeList
          label="Tags"
          listKey={repoPath}
          rows={rows}
          preferredIndex={0}
          onToggleFolder={onToggleFolder}
          onActivateBranch={show}
          renderBranch={renderTag}
          footer={footer}
        />
      )}
    </>
  )
}
