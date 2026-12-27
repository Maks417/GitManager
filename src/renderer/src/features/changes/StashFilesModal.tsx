import { useEffect, useEffectEvent, useState } from 'react'
import type React from 'react'
import type { DiffResult, StashEntry, StashFile, StashFiles } from '@shared/ipc'
import { Banner, FileStatusDot, Modal, RepoFolderBadge } from '../../components/ui'
import { omittedFilesNote } from '../../lib/copy'
import { toErrorMessage } from '../../lib/errors'
import { createDiffNavigation } from '../../logic/diff-navigation'
import { nextListIndex } from '../../logic/list-nav'
import { useLayoutPrefsState } from '../../state/LayoutProvider'
import { DiffViewSwitch } from '../diff/DiffViewSwitch'
import { FileDiffViewer } from '../lazy-monaco-views'
import { SyntaxHighlightToggle } from '../diff/SyntaxHighlightToggle'

interface Props {
  repoPath: string
  stash: StashEntry
  onClose: () => void
  /** Reading failed, perhaps because the stash moved or is gone: the list behind the dialog reloads. */
  onFailed: () => void
}

const dialogStyle: React.CSSProperties = {
  width: 'min(1200px, 96vw)',
  height: 'min(860px, 92vh)',
  display: 'flex',
  flexDirection: 'column'
}

const optionId = (index: number): string => `stash-file-${index}`

/** A path can be both a tracked change and an untracked file (removed from the index, kept on disk). */
const fileKey = (file: StashFile): string => `${file.untracked ? 'untracked' : 'tracked'}:${file.path}`

/** The files in a stash, untracked ones included, with the diff of the selected one. */
export function StashFilesModal({ repoPath, stash, onClose, onFailed }: Props): React.JSX.Element {
  const { diffView, syntaxHighlighting } = useLayoutPrefsState()
  const [diffNavigation] = useState(createDiffNavigation)
  const [content, setContent] = useState<StashFiles | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [selected, setSelected] = useState(0)
  const [diff, setDiff] = useState<{ key: string; result: DiffResult } | null>(null)
  const [diffError, setDiffError] = useState<{ key: string; message: string } | null>(null)
  const { reflogSelector: ref, sha } = stash
  const failed = useEffectEvent(onFailed)

  useEffect(() => {
    let cancelled = false
    window.gitManager.git.stashFiles(repoPath, ref, sha).then(
      (result) => {
        if (!cancelled) setContent(result)
      },
      (err) => {
        if (cancelled) return
        setError(toErrorMessage(err))
        failed()
      }
    )
    return () => {
      cancelled = true
    }
  }, [repoPath, ref, sha])

  const files = content?.files ?? []
  const file = files[selected]
  const key = file ? fileKey(file) : ''
  useEffect(() => {
    if (!file) return
    let cancelled = false
    window.gitManager.git
      .stashFileDiff({ repoPath, ref, sha, path: file.path, oldPath: file.oldPath, untracked: file.untracked })
      .then(
        (result) => {
          if (!cancelled) setDiff({ key, result })
        },
        (err) => {
          if (cancelled) return
          setDiffError({ key, message: toErrorMessage(err) })
          failed()
        }
      )
    return () => {
      cancelled = true
    }
  }, [repoPath, ref, sha, file, key])

  const onListKeyDown = (e: React.KeyboardEvent<HTMLUListElement>): void => {
    const next = nextListIndex(e.key, selected, files.length)
    if (next === null) return
    e.preventDefault()
    setSelected(next)
    document.getElementById(optionId(next))?.scrollIntoView({ block: 'nearest' })
  }

  return (
    <Modal
      title={`Files in ${ref}`}
      onClose={onClose}
      className="file-history-modal stash-files-modal"
      bodyClassName="file-history-body"
      style={dialogStyle}
    >
      <p className="muted modal-lead" title={stash.message}>
        {stash.message}
      </p>
      {error && <Banner>{error}</Banner>}
      <div className="file-history-layout">
        <ul
          className="file-list file-history-list"
          role="listbox"
          aria-label="Files in the stash"
          tabIndex={0}
          aria-activedescendant={file ? optionId(selected) : undefined}
          onKeyDown={onListKeyDown}
        >
          {files.map((f, index) => (
            <li
              key={fileKey(f)}
              id={optionId(index)}
              role="option"
              aria-selected={index === selected}
              className={index === selected ? 'active' : ''}
              onClick={() => setSelected(index)}
              title={f.oldPath ? `${f.oldPath} → ${f.path}` : f.path}
            >
              <div className="row-inline">
                <FileStatusDot kind={f.untracked ? 'untracked' : f.status} oldPath={f.oldPath} />
                <span className="cell-ellipsis">{f.path}</span>
                <RepoFolderBadge submodule={f.submodule} />
              </div>
            </li>
          ))}
          {content?.omittedFiles ? (
            <li className="muted" role="presentation">
              {omittedFilesNote(content.omittedFiles)}
            </li>
          ) : null}
          {!error && files.length === 0 && (
            <li className="muted" role="presentation">
              {content ? 'No file changes' : 'Loading…'}
            </li>
          )}
        </ul>
        <div className="diff-host">
          <div className="diff-toolbar">
            {file && (
              <span className="muted cell-ellipsis">{file.oldPath ? `${file.oldPath} → ${file.path}` : file.path}</span>
            )}
            <div className="diff-toolbar-end">
              <SyntaxHighlightToggle />
              <DiffViewSwitch navigation={diffNavigation} />
            </div>
          </div>
          <div className="diff-editor-slot">
            {diff && diff.key === key ? (
              <FileDiffViewer
                diff={diff.result}
                editorKey={`stash:${sha}:${key}`}
                sideBySide={diffView === 'side-by-side'}
                syntaxHighlighting={syntaxHighlighting}
                navigation={diffNavigation}
              />
            ) : diffError && diffError.key === key ? (
              <Banner>{diffError.message}</Banner>
            ) : (
              <div className="empty-state muted">{file ? 'Loading diff…' : ''}</div>
            )}
          </div>
        </div>
      </div>
    </Modal>
  )
}
