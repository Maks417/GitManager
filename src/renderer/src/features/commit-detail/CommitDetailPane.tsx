import { memo, useState } from 'react'
import type React from 'react'
import { Copy, Ellipsis, GitBranch, GitMerge } from 'lucide-react'
import { CommitBody } from './CommitBody'
import { DiffViewSwitch } from '../diff/DiffViewSwitch'
import { SyntaxHighlightToggle } from '../diff/SyntaxHighlightToggle'
import { FileDiffViewer } from '../lazy-monaco-views'
import { Splitter } from '../../components/Splitter'
import { ChangedFilesList } from '../../components/ChangedFilesList'
import { Button } from '../../components/ui'
import { confirmMerge, confirmRebase, omittedFilesNote } from '../../lib/copy'
import { formatRelativeDate } from '../../lib/format'
import { canMoveTo } from '../../logic/commit-actions'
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
  const detailSha = detail?.commit.sha ?? null
  // The commit a diff was loaded for: while the next commit's diff loads, the last one stays on screen and
  // must keep its editor rather than remount under the new commit's key.
  const [diffOwner, setDiffOwner] = useState({ diff, sha: detailSha })
  if (diffOwner.diff !== diff) setDiffOwner({ diff, sha: detailSha })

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

  const fileTarget = (f: (typeof files)[number]): FileTarget => ({
    path: f.path,
    sha: commit.sha,
    parentSha: commit.parents[0],
    deletedInCommit: f.status === 'deleted',
    // A first guess: the menu asks what is there now.
    inWorkTree: f.status !== 'deleted',
    isRepository: f.submodule
  })

  /** Back to the commit list this file list was entered from. */
  const leaveFiles = (): boolean => {
    const commits = document.querySelector<HTMLElement>('.history-table')
    commits?.focus()
    return commits !== null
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
        <ChangedFilesList
          label="Changed files"
          className="inspector-files"
          idPrefix="inspector-file"
          listKey={commit.sha}
          files={files}
          selected={selectedFile}
          onSelect={setSelectedFile}
          onMenu={(f, point) => openFileMenu(fileTarget(f), point)}
          onEscape={leaveFiles}
          omitted={detail.omittedFiles}
          paneFocus
        >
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
        </ChangedFilesList>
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
