import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type React from 'react'
import { createPortal } from 'react-dom'
import {
  Archive,
  ArrowUpFromLine,
  ChevronDown,
  ChevronRight,
  Ellipsis,
  Eye,
  History,
  ListMinus,
  ListPlus,
  Minus,
  Play,
  Plus,
  Trash2
} from 'lucide-react'
import type { GitIdentity, PartialAction, PartialSelection, StashEntry, StashOptions } from '@shared/ipc'
import { ChangesFileList } from './ChangesFileList'
import { ChangesFilterBox } from './ChangesFilterBox'
import { CommitForm } from './CommitForm'
import { StashFilesModal } from './StashFilesModal'
import { StashModal } from './StashModal'
import { activeFolderOf, useChangesTree } from './useChangesTree'
import { DiffViewSwitch } from '../diff/DiffViewSwitch'
import { SyntaxHighlightToggle } from '../diff/SyntaxHighlightToggle'
import { FileDiffViewer } from '../lazy-monaco-views'
import { FileListViewSwitch } from '../../components/FileListViewSwitch'
import { OperationBar } from '../../components/OperationBar'
import { Splitter } from '../../components/Splitter'
import { Button, IconButton, SegmentedControl } from '../../components/ui'
import { useLatestRef } from '../../hooks/useLatestRef'
import { confirmDiscard, confirmDiscardPart, confirmDropStash } from '../../lib/copy'
import { toErrorMessage } from '../../lib/errors'
import {
  actionLabel,
  actionScope,
  actionSide,
  bulkLabel,
  canApply,
  focusAfterAction,
  folderAction,
  isChanged,
  isStaged,
  shownCount,
  type FileAction
} from '../../logic/changes-scope'
import { buildFileTree, type FileTreeFolder } from '../../logic/file-tree'
import { pathFilter } from '../../logic/path-filter'
import { createDiffNavigation } from '../../logic/diff-navigation'
import { CHANGES_FILES_MIN } from '../../logic/pane-fit'
import { errorSource } from '../../logic/error-queue'
import { useAppStatusActions } from '../../state/AppStatusProvider'
import { useConfirm } from '../../state/ConfirmProvider'
import { useDialogActions } from '../../state/DialogsProvider'
import { useGitActions, useRemoteOp } from '../../state/GitActionsProvider'
import { LongRunningNotice } from '../../shell/LongRunningNotice'
import { useHistoryState } from '../../state/HistoryProvider'
import {
  useLayoutActions,
  useLayoutPaneFiles,
  useLayoutPrefsState
} from '../../state/LayoutProvider'
import { useActiveRepo, useSession, useSessionActions, useStatus } from '../../state/RepoSessionProvider'
import {
  useSelectionActions,
  useSelectionDiffContent,
  useSelectionFocus
} from '../../state/SelectionProvider'
import { useWorkingTreeActions } from '../../state/WorkingTreeProvider'

function formatIdentity(id: GitIdentity | null | undefined): string {
  if (!id) return 'Loading identity…'
  if (!id.name && !id.email) return 'No name/email set — commits will fail'
  if (!id.name) return `(no name) <${id.email}>`
  if (!id.email) return `${id.name} <no email>`
  return `${id.name} <${id.email}>`
}

const NONE_CHECKED: ReadonlySet<string> = new Set()

export const WorkingTreeDetailPane = memo(function WorkingTreeDetailPane(): React.JSX.Element {
  const repoPath = useActiveRepo().path
  const { status, statusLoaded } = useStatus()
  const { identity, rebaseInProgress, mergeInProgress, sequencerOp } = useSession()
  const { afterGitMutation } = useSessionActions()
  const { focusedStatusPath: focusedPath, diffSide } = useSelectionFocus()
  const { diff, diffLoading } = useSelectionDiffContent()
  const { setFocusedStatusPath, setDiffSide } = useSelectionActions()
  const { headSha } = useHistoryState()
  const { setError: onError } = useAppStatusActions()
  const { goHistory } = useWorkingTreeActions()
  const { openDialog } = useDialogActions()
  const { rebaseContinue, rebaseSkip, rebaseAbort, mergeAbort, sequencerStep } = useGitActions()
  // A push after a commit shows its own progress and Cancel.
  const remoteOp = useRemoteOp()
  const { diffView, fileListView, syntaxHighlighting } = useLayoutPrefsState()
  const { persistLayout } = useLayoutActions()
  const {
    changesFilesWidth: filesWidth,
    changesFilesMaxWidth: filesMaxWidth,
    setChangesFilesWidth
  } = useLayoutPaneFiles()
  const confirm = useConfirm()
  const canAmend = Boolean(headSha)

  const [diffNavigation] = useState(createDiffNavigation)
  const [checked, setChecked] = useState<ReadonlySet<string>>(NONE_CHECKED)
  const [filter, setFilter] = useState('')
  const fileListRef = useRef<HTMLDivElement>(null)
  const [busy, setBusy] = useState(false)
  /**
   * The diff a hunk or line action was applied to. Its toolbar stays hidden until the reloaded diff arrives:
   * a second action on the old one would only fail as stale.
   */
  const [appliedTo, setAppliedTo] = useState<typeof diff>(null)
  const [stashes, setStashes] = useState<StashEntry[]>([])
  const [stashesExpanded, setStashesExpanded] = useState(false)
  const [stashDialogOpen, setStashDialogOpen] = useState(false)
  /** The stash whose files are shown. */
  const [viewedStash, setViewedStash] = useState<StashEntry | null>(null)

  const focused = useMemo(() => status.find((s) => s.path === focusedPath), [status, focusedPath])
  const bothSides = Boolean(focused?.staged && focused?.unstaged)
  const identityReady = Boolean(identity?.name && identity?.email)
  // A clean tree has no filter box, so a filter must not wait there for the next changes.
  if (filter && status.length === 0) setFilter('')
  const matches = useMemo(() => pathFilter(filter), [filter])
  const filtering = matches !== null
  const asTree = fileListView === 'tree'
  /** In the order they show in, sorted once and not again for every letter of the filter. */
  const ordered = useMemo(() => (asTree ? buildFileTree(status).files : status), [asTree, status])
  /** The files the filter lets through. Every action below works on these only. */
  const shown = useMemo(() => (matches ? ordered.filter((s) => matches(s.path)) : ordered), [ordered, matches])
  const stagedShown = useMemo(() => shown.filter(isStaged), [shown])
  const changesShown = useMemo(() => shown.filter(isChanged), [shown])
  const tree = useChangesTree(repoPath, asTree, filtering, stagedShown, changesShown, {
    path: focusedPath,
    side: diffSide
  })
  const activeFolder = activeFolderOf(tree)
  const stagedCount = useMemo(() => status.filter(isStaged).length, [status])
  const changesCount = useMemo(() => status.filter(isChanged).length, [status])
  const checkedCount = useMemo(() => status.filter((s) => checked.has(s.path)).length, [status, checked])
  const checkedShownCount = useMemo(() => shown.filter((s) => checked.has(s.path)).length, [shown, checked])

  const loadStashes = useCallback(async (): Promise<void> => {
    try {
      setStashes(await window.gitManager.git.stashList(repoPath))
    } catch {
      setStashes([])
    }
  }, [repoPath])

  // Stashing, popping and committing change the file count; reload the stash list when it changes.
  useEffect(() => {
    let cancelled = false
    window.gitManager.git.stashList(repoPath).then(
      (list) => {
        if (!cancelled) setStashes(list)
      },
      () => {
        if (!cancelled) setStashes([])
      }
    )
    return () => {
      cancelled = true
    }
  }, [repoPath, status.length])

  /** `action` names what is done, so that its error goes when the same action succeeds later. */
  const run = async (fn: () => Promise<void>, action?: string): Promise<void> => {
    const source = action ? errorSource(action, repoPath) : undefined
    setBusy(true)
    onError(null)
    try {
      await fn()
      if (source) onError(null, source)
    } catch (err) {
      onError(toErrorMessage(err), source)
    } finally {
      // Refresh after failures too: a failed step (a push after a successful commit, a stash pop
      // with conflicts) can still have changed the repository.
      await afterGitMutation({ history: 'tip' }).catch(() => undefined)
      await loadStashes()
      setBusy(false)
    }
  }

  /** From the options dialog, which shows the error itself and stays open with what was typed. */
  const stashWithOptions = async (message: string, options: StashOptions): Promise<void> => {
    setBusy(true)
    onError(null)
    try {
      await window.gitManager.git.stash(repoPath, message || undefined, options)
      onError(null, errorSource('stash', repoPath))
      setStashDialogOpen(false)
    } finally {
      await afterGitMutation({ history: 'tip' }).catch(() => undefined)
      await loadStashes()
      setBusy(false)
    }
  }

  /** Stage, unstage or discard one hunk or the selected lines of the diff shown. */
  const applyPartial = async (selection: PartialSelection, action: PartialAction): Promise<void> => {
    const fingerprint = diff?.hunks?.fingerprint
    const path = diff?.path
    if (!fingerprint || !path) return
    if (action === 'discard' && !(await confirm(confirmDiscardPart('hunk' in selection ? 'hunk' : 'lines', path)))) {
      return
    }
    setAppliedTo(diff)
    await run(() =>
      window.gitManager.git.applyPartial({ repoPath, path, side: diffSide, action, fingerprint, selection })
    )
  }

  // The diff on screen is not the one being reloaded (a file or side change, a refresh in between, a load
  // while busy) or a new load arrived: hunk actions apply to what is shown.
  const awaitingReload = appliedTo !== null && appliedTo === diff

  const toggleChecked = useCallback((path: string): void => {
    setChecked((prev) => {
      const next = new Set(prev)
      if (!next.delete(path)) next.add(path)
      return next
    })
  }, [])

  const setGroupChecked = useCallback((paths: string[], selected: boolean): void => {
    setChecked((prev) => {
      const next = new Set(prev)
      for (const p of paths) {
        if (selected) next.add(p)
        else next.delete(p)
      }
      return next
    })
  }, [])

  const clearChecked = useCallback((): void => setChecked(NONE_CHECKED), [])

  /**
   * Stage, unstage or discard whole files. `uncheck` are the checks to clear afterwards. When the focused
   * file leaves its list, the next one there takes the focus, so a list can be worked through. The same goes for
   * the active `folder` of a tree, once none of its files are left.
   */
  const applyToFiles = async (
    action: FileAction,
    paths: string[],
    uncheck: string[],
    folder?: FileTreeFolder
  ): Promise<void> => {
    if (busy || paths.length === 0) return
    if (action === 'discard') {
      const nested = status.filter((s) => s.nestedRepo && paths.includes(s.path)).map((s) => s.path)
      if (!(await confirm(confirmDiscard(paths, nested)))) return
    }
    const side = actionSide(action)
    const onShow = tree && new Set(tree[side].rows.flatMap((row) => (row.kind === 'file' ? [row.key] : [])))
    const leaves = folder !== undefined && folder.end - folder.start === paths.length
    const next =
      leaves || diffSide === side
        ? focusAfterAction(
            side === 'staged' ? stagedShown : changesShown,
            leaves ? paths.at(-1)! : focusedPath,
            paths,
            onShow ? (path) => onShow.has(path) : undefined
          )
        : null
    if (next) {
      setFocusedStatusPath(next)
      setDiffSide(side)
    }
    await run(async () => {
      try {
        await window.gitManager.git[action](repoPath, paths)
      } catch (err) {
        if (next) {
          setFocusedStatusPath((current) => (current === next ? focusedPath : current))
          setDiffSide(diffSide)
        }
        throw err
      }
      setGroupChecked(uncheck, false)
    }, action)
  }

  // The rows are memoized, so their callback stays the same.
  const applyRef = useLatestRef(applyToFiles)
  const onFileAction = useCallback(
    (action: FileAction, path: string): void => void applyRef.current(action, [path], [path]),
    [applyRef]
  )

  const applyToFolder = (action: FileAction, folder: FileTreeFolder): void => {
    if (!tree) return
    const entries = tree[actionSide(action)].tree.files.slice(folder.start, folder.end)
    const { paths } = folderAction(action, entries)
    void applyToFiles(action, paths, paths, folder)
  }
  const applyToFolderRef = useLatestRef(applyToFolder)
  const onFolderAction = useCallback(
    (action: FileAction, folder: FileTreeFolder): void => applyToFolderRef.current(action, folder),
    [applyToFolderRef]
  )

  /** From the filter box to the list, on a file the filter shows. */
  const focusFileList = (): void => {
    const visible = diffSide === 'staged' ? stagedShown : changesShown
    const first = stagedShown[0] ?? changesShown[0]
    if (first && !activeFolder && !visible.some((s) => s.path === focusedPath)) {
      setFocusedStatusPath(first.path)
      setDiffSide(stagedShown.length > 0 ? 'staged' : 'unstaged')
    }
    fileListRef.current?.focus()
  }

  const actionButton = (action: FileAction, icon: React.ReactNode): React.JSX.Element => {
    const scope = actionScope(
      action,
      shown,
      checked,
      { path: focusedPath, side: diffSide },
      activeFolder && { path: activeFolder.folder.path, side: activeFolder.side, entries: activeFolder.entries }
    )
    const { text, hint, title } = actionLabel(action, scope)
    return (
      <Button
        icon={icon}
        hint={hint}
        title={title}
        data-file-action={action}
        disabled={busy || scope.paths.length === 0}
        onClick={() =>
          void applyToFiles(
            action,
            scope.paths,
            scope.source === 'checked' ? shown.map((s) => s.path) : scope.paths,
            scope.source === 'folder' ? activeFolder?.folder : undefined
          )
        }
      >
        {text}
      </Button>
    )
  }

  const bulkButton = (action: 'stage' | 'unstage', icon: React.ReactNode): React.JSX.Element => {
    const entries = action === 'stage' ? changesShown.filter((s) => canApply('stage', s)) : stagedShown
    const { text, hint, title } = bulkLabel(action, entries.length, filtering)
    return (
      <Button
        icon={icon}
        hint={hint}
        title={title}
        data-file-action={`${action}-all`}
        disabled={busy || entries.length === 0}
        onClick={() =>
          void applyToFiles(
            action,
            entries.map((s) => s.path),
            shown.map((s) => s.path)
          )
        }
      >
        {text}
      </Button>
    )
  }

  const identityBar = (
    <div className="identity-bar">
      <div className="cell-ellipsis muted" title={formatIdentity(identity)}>
        Committing as {formatIdentity(identity)}
      </div>
      <button type="button" className="ghost-btn" onClick={() => openDialog('identity')}>
        Change
      </button>
    </div>
  )

  // Unlike staging and committing, these wait for a running fetch.
  const operationBlocked = busy || Boolean(remoteOp)
  const operationBar = rebaseInProgress ? (
    <OperationBar
      kind="rebase"
      variant="pane"
      busy={operationBlocked}
      onContinue={() => run(rebaseContinue)}
      onSkip={() => run(rebaseSkip)}
      onAbort={() => run(rebaseAbort)}
    />
  ) : mergeInProgress ? (
    <OperationBar kind="merge" variant="pane" busy={operationBlocked} onAbort={() => run(mergeAbort)} />
  ) : sequencerOp ? (
    <OperationBar
      kind={sequencerOp}
      variant="pane"
      busy={operationBlocked}
      onContinue={() => run(() => sequencerStep('continue'))}
      onSkip={() => run(() => sequencerStep('skip'))}
      onAbort={() => run(() => sequencerStep('abort'))}
    />
  ) : null

  const stashActionLabel =
    status.length === 0
      ? 'Nothing to stash'
      : !canAmend
        ? 'Cannot stash before the first commit'
        : 'Stash including untracked'

  const stashPanel = (
    <div className="stash-panel">
      <div className="stash-panel-header panel-disclosure-row">
        <button
          type="button"
          className="panel-title panel-disclosure"
          onClick={() => setStashesExpanded((v) => !v)}
          aria-expanded={stashesExpanded}
          title={stashesExpanded ? 'Collapse Stashes' : 'Expand Stashes'}
        >
          <span>
            Stashes{stashes.length > 0 ? ` (${stashes.length})` : ''}
          </span>
          <span className="muted">
            {stashesExpanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
          </span>
        </button>
        <div className="stash-split" role="group" aria-label="Stash changes">
          <IconButton
            label={stashActionLabel}
            className="has-hint-above has-hint-end"
            disabled={busy || status.length === 0 || !canAmend}
            onClick={() => void run(() => window.gitManager.git.stash(repoPath), 'stash')}
          >
            <Archive size={16} strokeWidth={1.75} />
          </IconButton>
          <IconButton
            label="Stash with options…"
            hint="Stash with a message or options"
            className="stash-options-btn has-hint-above has-hint-end"
            aria-haspopup="dialog"
            disabled={busy || status.length === 0 || !canAmend}
            onClick={() => setStashDialogOpen(true)}
          >
            <Ellipsis size={16} strokeWidth={1.75} />
          </IconButton>
        </div>
      </div>
      {stashesExpanded && (
        <div className="stash-panel-body">
          {stashes.length === 0 ? (
            <p className="muted text-sm stash-empty">No stashes</p>
          ) : (
            <ul className="stash-list" aria-label="Stashes">
              {stashes.map((s) => (
                <li key={s.reflogSelector}>
                  <div className="cell-ellipsis" title={s.message}>
                    <code>{s.reflogSelector}</code> {s.message}
                  </div>
                  <div className="stash-row-actions">
                    <Button
                      className="stash-view-btn"
                      icon={<Eye size={14} strokeWidth={1.75} />}
                      hint={`Show the files in ${s.reflogSelector}`}
                      aria-haspopup="dialog"
                      onClick={() => setViewedStash(s)}
                    >
                      View
                    </Button>
                    <Button
                      icon={<Play size={14} strokeWidth={1.75} />}
                      disabled={busy}
                      hint="Apply stash (keep entry)"
                      title="Apply stash (keep entry)"
                      onClick={() => void run(() => window.gitManager.git.stashApply(repoPath, s.reflogSelector, s.sha), 'stash-apply')}
                    >
                      Apply
                    </Button>
                    <Button
                      icon={<ArrowUpFromLine size={14} strokeWidth={1.75} />}
                      disabled={busy}
                      hint="Pop stash (apply and drop)"
                      title="Pop stash (apply and drop)"
                      onClick={() => void run(() => window.gitManager.git.stashPop(repoPath, s.reflogSelector, s.sha), 'stash-pop')}
                    >
                      Pop
                    </Button>
                    <Button
                      icon={<Trash2 size={14} strokeWidth={1.75} />}
                      disabled={busy}
                      hint={`Drop ${s.reflogSelector}`}
                      title={`Drop ${s.reflogSelector}`}
                      onClick={() =>
                        void confirm(confirmDropStash(s.reflogSelector)).then((ok) => {
                          if (ok) void run(() => window.gitManager.git.stashDrop(repoPath, s.reflogSelector, s.sha))
                        })
                      }
                    >
                      Drop
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  )

  // Keyed, so that an open dialog survives the switch between the two layouts below.
  const stashDialogs = createPortal(
    <>
      {stashDialogOpen && (
        <StashModal
          canKeepStaged={stagedCount > 0 && changesCount > 0}
          onClose={() => setStashDialogOpen(false)}
          onStash={stashWithOptions}
        />
      )}
      {viewedStash && (
        <StashFilesModal
          repoPath={repoPath}
          stash={viewedStash}
          onClose={() => setViewedStash(null)}
          onFailed={() => void loadStashes()}
        />
      )}
    </>,
    document.body,
    'stash-dialogs'
  )

  // While merging, keep the commit form even with a clean tree so the merge can be concluded.
  if (status.length === 0 && !mergeInProgress) {
    return (
      <div className="changes-workspace changes-workspace-empty">
        <div className="empty-state changes-empty">
          {statusLoaded ? (
            <div>
              <h3>Working tree clean</h3>
              <p className="muted">No uncommitted changes.</p>
              <Button
                variant="primary"
                className="mt-3"
                icon={<History size={16} strokeWidth={1.75} />}
                hint="Browse commit history"
                title="Browse commit history"
                onClick={goHistory}
              >
                Browse History
              </Button>
            </div>
          ) : (
            <p className="muted">Loading changes…</p>
          )}
        </div>
        <div className="changes-footer-stack">
          <LongRunningNotice busy={busy && !remoteOp} repoPath={repoPath} />
          {operationBar}
          {stashPanel}
          {identityBar}
        </div>
        {stashDialogs}
      </div>
    )
  }

  return (
    <div className="changes-workspace" style={{ ['--changes-files-width' as string]: `${filesWidth}px` }}>
      <aside className="changes-sidebar">
        <div className="changes-sidebar-header">
          <div className="panel-title changes-files-title">
            <label className="row-inline changes-select-all">
              <input
                type="checkbox"
                checked={shown.length > 0 && checkedShownCount === shown.length}
                disabled={busy || shown.length === 0}
                onChange={(e) => {
                  setGroupChecked(
                    shown.map((s) => s.path),
                    e.target.checked
                  )
                }}
                title={filtering ? 'Select all shown files' : 'Select all files'}
              />
              <span>Files</span>
            </label>
            <FileListViewSwitch />
          </div>
          <span className="muted text-sm changes-files-meta">
            {shownCount(shown.length, status.length, filtering)} file{status.length === 1 ? '' : 's'}
            {status.length > 0 && (
              <>
                {' · '}
                <span className="changes-count-staged">{shownCount(stagedShown.length, stagedCount, filtering)}</span> staged
                {' · '}
                <span className="changes-count-unstaged">
                  {shownCount(changesShown.length, changesCount, filtering)}
                </span>{' '}
                unstaged
              </>
            )}
            {checkedCount > 0 ? ` · ${checkedCount} checked` : ''}
            {checkedCount > checkedShownCount ? ` (${checkedCount - checkedShownCount} hidden)` : ''}
          </span>
          <LongRunningNotice busy={busy && !remoteOp} repoPath={repoPath} />
          {operationBar}
          <div className="changes-actions">
            {actionButton('stage', <Plus size={16} strokeWidth={1.75} />)}
            {bulkButton('stage', <ListPlus size={16} strokeWidth={1.75} />)}
            {actionButton('unstage', <Minus size={16} strokeWidth={1.75} />)}
            {bulkButton('unstage', <ListMinus size={16} strokeWidth={1.75} />)}
            {actionButton('discard', <Trash2 size={16} strokeWidth={1.75} />)}
          </div>
          <ChangesFilterBox value={filter} onChange={setFilter} onLeave={focusFileList} />
        </div>
        <ChangesFileList
          listRef={fileListRef}
          stagedEntries={stagedShown}
          changesEntries={changesShown}
          stagedTotal={stagedCount}
          changesTotal={changesCount}
          filtering={filtering}
          tree={tree}
          checked={checked}
          busy={busy}
          onFileAction={onFileAction}
          onFolderAction={onFolderAction}
          onToggleChecked={toggleChecked}
          onSetGroupChecked={setGroupChecked}
        />
        {stashPanel}
        <CommitForm
          // Each repository restores its own saved draft.
          key={repoPath}
          repoPath={repoPath}
          busy={busy}
          headSha={headSha}
          identityReady={identityReady}
          identityBar={identityBar}
          stagedCount={stagedCount}
          changesCount={changesCount}
          mergeInProgress={mergeInProgress}
          run={run}
          onCommitted={clearChecked}
        />
      </aside>
      <Splitter
        axis="x"
        className="splitter-inline-x"
        value={filesWidth}
        min={CHANGES_FILES_MIN}
        max={filesMaxWidth}
        onChange={setChangesFilesWidth}
        onChangeEnd={(w) => persistLayout({ changesFilesWidth: w })}
        title="Resize changes panel"
      />
      <div className="diff-host changes-diff">
        <div className="diff-toolbar">
          {bothSides && (
            <>
              <span className="muted">Show</span>
              <SegmentedControl
                ariaLabel="Diff side"
                value={diffSide}
                onChange={setDiffSide}
                options={[
                  { value: 'unstaged', label: 'Unstaged', hint: 'Show the unstaged changes' },
                  { value: 'staged', label: 'Staged', hint: 'Show the staged changes' }
                ]}
              />
            </>
          )}
          <div className="diff-toolbar-end">
            <SyntaxHighlightToggle />
            <DiffViewSwitch navigation={diffNavigation} />
          </div>
        </div>
        <div className={`diff-editor-slot${diffLoading && diff ? ' is-stale' : ''}`}>
          {diff ? (
            <FileDiffViewer
              diff={diff}
              editorKey={`${diff.path}:${diffSide}`}
              sideBySide={diffView === 'side-by-side'}
              syntaxHighlighting={syntaxHighlighting}
              navigation={diffNavigation}
              workTreeSide={diffSide}
              hunkActions={
                busy || diffLoading || awaitingReload || focused?.conflicted
                  ? undefined
                  : { side: diffSide, run: applyPartial }
              }
            />
          ) : diffLoading ? (
            <div className="empty-state muted">Loading diff…</div>
          ) : (
            <div className="empty-state muted">Select a file to view its changes</div>
          )}
        </div>
      </div>
      {stashDialogs}
    </div>
  )
})
