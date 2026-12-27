import { memo, useEffect, useRef, useState } from 'react'
import type React from 'react'
import { Copy, Ellipsis, GitBranch, GitMerge } from 'lucide-react'
import { CommitBody } from './CommitBody'
import { DiffViewSwitch } from '../diff/DiffViewSwitch'
import { SyntaxHighlightToggle } from '../diff/SyntaxHighlightToggle'
import { FileDiffViewer } from '../lazy-monaco-views'
import { Splitter } from '../../components/Splitter'
import { LIST_ROW_ATTR, ListSpacer, useListWindow } from '../../hooks/useListWindow'
import { Button, FileStatusDot, isMenuKey, menuPointFor, RepoFolderBadge } from '../../components/ui'
import { confirmMerge, confirmRebase, omittedFilesNote } from '../../lib/copy'
import { formatRelativeDate } from '../../lib/format'
import { canMoveTo } from '../../logic/commit-actions'
import { nextListIndex } from '../../logic/list-nav'
import { createDiffNavigation } from '../../logic/diff-navigation'
import { INSPECTOR_FILES_MIN } from '../../logic/pane-fit'
import { useAppStatus, useAppStatusActions } from '../../state/AppStatusProvider'
import { useCommitMenu } from '../../state/CommitMenuProvider'
import type { FileTarget } from '../../state/FileMenuProvider'
import { useConfirm } from '../../state/ConfirmProvider'
import { useFileMenu } from '../../state/FileMenuProvider'
import { useGitActions } from '../../state/GitActionsProvider'
import { useHistoryState } from '../../state/HistoryProvider'
import {
  useLayoutActions,
  useLayoutPaneFiles,
  useLayoutPrefsState
} from '../../state/LayoutProvider'
import { useSession } from '../../state/RepoSessionProvider'
import {
  useSelectionActions,
  useSelectionCore,
  useSelectionDetail,
  useSelectionDiffContent
} from '../../state/SelectionProvider'

const fileOptionId = (index: number): string => `inspector-file-${index}`

export const CommitDetailPane = memo(function CommitDetailPane(): React.JSX.Element {
  const { busy } = useAppStatus()
  const { rebaseInProgress, mergeInProgress, sequencerOp } = useSession()
  const { headSha } = useHistoryState()
  const { copyText } = useAppStatusActions()
  const { detail, selectedFile } = useSelectionDetail()
  const { diff, diffLoading } = useSelectionDiffContent()
  const { selectedSha } = useSelectionCore()
  const { setSelectedFile } = useSelectionActions()
  const { diffView, syntaxHighlighting } = useLayoutPrefsState()
  const { persistLayout } = useLayoutActions()
  const {
    inspectorFilesWidth: filesWidth,
    inspectorFilesMaxWidth: filesMaxWidth,
    setInspectorFilesWidth
  } = useLayoutPaneFiles()
  const { runMergeOrRebase } = useGitActions()
  const confirm = useConfirm()
  const { openCommitMenu } = useCommitMenu()
  const { openFileMenu } = useFileMenu()
  const [diffNavigation] = useState(createDiffNavigation)
  const filesRef = useRef<HTMLUListElement>(null)
  // A commit can change thousands of files; only the rows near the viewport are rendered.
  const filesWindow = useListWindow(filesRef, filesRef, detail?.files.length ?? 0)
  const detailSha = detail?.commit.sha ?? null
  // The commit a diff was loaded for: while the next commit's diff loads, the last one stays on screen and
  // must keep its editor rather than remount under the new commit's key.
  const [diffOwner, setDiffOwner] = useState({ diff, sha: detailSha })
  if (diffOwner.diff !== diff) setDiffOwner({ diff, sha: detailSha })

  // Each commit's file list starts at its top, where its first file is selected.
  useEffect(() => {
    if (filesRef.current) filesRef.current.scrollTop = 0
  }, [detailSha])

  if (!detail) {
    return (
      <div className="empty-state">
        <div>
          <h3>Commit details</h3>
          <p className="muted">Select a commit in the graph to inspect its changes.</p>
        </div>
      </div>
    )
  }

  const { commit, files } = detail
  // Moving to another commit: this one stays shown, dimmed, until the new detail arrives.
  const stale = commit.sha !== selectedSha
  const canCombine = !stale && canMoveTo(commit.sha, headSha, { busy, rebaseInProgress, mergeInProgress, sequencerOp })
  const selectedIndex = files.findIndex((f) => f.path === selectedFile?.path)

  const fileTarget = (f: (typeof files)[number]): FileTarget => ({
    path: f.path,
    sha: commit.sha,
    deletedInCommit: f.status === 'deleted',
    // Not known for the others: one deleted later gets an error that says so.
    inWorkTree: f.status !== 'deleted',
    isRepository: f.submodule
  })

  const onFilesKeyDown = (e: React.KeyboardEvent<HTMLUListElement>): void => {
    if (isMenuKey(e)) {
      const file = files[selectedIndex]
      if (!file) return
      e.preventDefault()
      filesWindow.scrollToRow(selectedIndex)
      // Next frame: a row scrolled into the window is rendered by then, and the scroll's own event (which
      // closes open menus) has fired.
      const id = fileOptionId(selectedIndex)
      requestAnimationFrame(() => {
        const row = document.getElementById(id)
        if (row) openFileMenu(fileTarget(file), menuPointFor(row))
      })
      return
    }
    if (e.key === 'Escape') {
      // Back to the commit list this file list was entered from.
      const commits = document.querySelector<HTMLElement>('.history-table')
      if (!commits) return
      e.preventDefault()
      commits.focus()
      return
    }
    const next = nextListIndex(e.key, selectedIndex, files.length)
    if (next === null) return
    e.preventDefault()
    setSelectedFile(files[next]!)
    filesWindow.scrollToRow(next)
  }

  return (
    <div className={`detail-fill inspector-fill${stale ? ' is-stale' : ''}`}>
      <div className="commit-meta commit-meta-compact">
        <div className="commit-meta-line">
          <span className="commit-meta-subject cell-ellipsis" title={commit.subject}>
            {commit.subject}
          </span>
          <span className="muted commit-meta-bits">
            <span className="sha" title={commit.sha}>
              {commit.shortSha}
            </span>
            {' · '}
            <span title={`${commit.authorName} <${commit.authorEmail}>`}>{commit.authorName}</span>
            {' · '}
            <span title={commit.authoredAt}>{formatRelativeDate(commit.authoredAt)}</span>
          </span>
          <div className="commit-meta-actions">
            <Button
              variant="ghost"
              icon={<Copy size={14} strokeWidth={1.75} />}
              hint="Copy full SHA"
              title="Copy full SHA"
              onClick={() => copyText(commit.sha, 'SHA copied')}
            >
              Copy SHA
            </Button>
            <Button
              variant="ghost"
              icon={<GitMerge size={14} strokeWidth={1.75} />}
              hint="Merge this commit into the current branch"
              title="Merge this commit into the current branch"
              disabled={!canCombine}
              onClick={() =>
                void confirm(confirmMerge(commit.shortSha)).then((ok) => {
                  if (ok) void runMergeOrRebase('merge', commit.sha)
                })
              }
            >
              Merge into current
            </Button>
            <Button
              variant="ghost"
              icon={<GitBranch size={14} strokeWidth={1.75} />}
              hint="Rebase the current branch onto this commit"
              title="Rebase the current branch onto this commit"
              disabled={!canCombine}
              onClick={() =>
                void confirm(confirmRebase(commit.shortSha)).then((ok) => {
                  if (ok) void runMergeOrRebase('rebase', commit.sha)
                })
              }
            >
              Rebase onto
            </Button>
            <Button
              variant="ghost"
              icon={<Ellipsis size={14} strokeWidth={1.75} />}
              hint="Cherry-pick, revert, reset, branch or tag at this commit"
              aria-haspopup="menu"
              onClick={(e) => {
                const r = e.currentTarget.getBoundingClientRect()
                openCommitMenu(commit, { x: r.left, y: r.bottom + 4 })
              }}
            >
              More
            </Button>
          </div>
        </div>
        {commit.body ? <CommitBody body={commit.body} /> : null}
      </div>
      <div className="inspector-body" style={{ ['--inspector-files-width' as string]: `${filesWidth}px` }}>
        <ul
          ref={filesRef}
          className="file-list inspector-files"
          role="listbox"
          aria-label="Changed files"
          tabIndex={0}
          aria-activedescendant={
            selectedIndex >= filesWindow.startIndex && selectedIndex < filesWindow.endIndex
              ? fileOptionId(selectedIndex)
              : undefined
          }
          onKeyDown={onFilesKeyDown}
          data-pane-focus
        >
          <ListSpacer rows={filesWindow.startIndex} rowHeight={filesWindow.rowHeight} />
          {files.slice(filesWindow.startIndex, filesWindow.endIndex).map((f, i) => (
            <li
              {...{ [LIST_ROW_ATTR]: '' }}
              key={f.path}
              id={fileOptionId(filesWindow.startIndex + i)}
              role="option"
              aria-selected={selectedFile?.path === f.path}
              className={selectedFile?.path === f.path ? 'active' : ''}
              onClick={() => setSelectedFile(f)}
              onContextMenu={(e) => {
                e.preventDefault()
                setSelectedFile(f)
                openFileMenu(fileTarget(f), { x: e.clientX, y: e.clientY })
              }}
              title={f.path}
            >
              <div className="row-inline">
                <FileStatusDot kind={f.status} oldPath={f.oldPath} />
                <span className="cell-ellipsis">{f.path}</span>
                <RepoFolderBadge submodule={f.submodule} />
              </div>
            </li>
          ))}
          <ListSpacer rows={files.length - filesWindow.endIndex} rowHeight={filesWindow.rowHeight} />
          {detail.omittedFiles ? (
            <li className="muted" role="presentation">
              {omittedFilesNote(detail.omittedFiles)}
            </li>
          ) : null}
          {files.length === 0 && (
            <li className="muted" role="presentation">
              No file changes
            </li>
          )}
        </ul>
        <Splitter
          axis="x"
          className="splitter-inline-x"
          value={filesWidth}
          min={INSPECTOR_FILES_MIN}
          max={filesMaxWidth}
          onChange={setInspectorFilesWidth}
          onChangeEnd={(w) => persistLayout({ inspectorFilesWidth: w })}
          title="Resize file list"
        />
        <div className="diff-host">
          <div className="diff-toolbar">
            <div className="diff-toolbar-end">
              <SyntaxHighlightToggle />
              <DiffViewSwitch navigation={diffNavigation} />
            </div>
          </div>
          <div className={`diff-editor-slot${diffLoading && diff ? ' is-stale' : ''}`}>
            {diff ? (
              <FileDiffViewer
                diff={diff}
                editorKey={`${diffOwner.sha ?? commit.sha}:${diff.path}`}
                sideBySide={diffView === 'side-by-side'}
                syntaxHighlighting={syntaxHighlighting}
                navigation={diffNavigation}
              />
            ) : diffLoading ? (
              <div className="empty-state muted">Loading diff…</div>
            ) : (
              <div className="empty-state muted">Select a file</div>
            )}
          </div>
        </div>
      </div>
    </div>
  )
})
