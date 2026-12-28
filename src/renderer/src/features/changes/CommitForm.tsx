import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react'
import type React from 'react'
import { Check, Pencil } from 'lucide-react'
import type { RemoteOpResult } from '@shared/ipc'
import { NOTHING_STAGED_COMMIT } from '@shared/git-messages'
import { Splitter } from '../../components/Splitter'
import { Button } from '../../components/ui'
import { RECOVERY_NOTE } from '../../lib/copy'
import { toErrorMessage } from '../../lib/errors'
import { COMMIT_BOX_MIN, commitBoxHeight, commitBoxMax } from '../../logic/commit-box-height'
import { loadCommitForm, saveCommitForm } from '../../logic/commit-drafts'
import {
  draftState,
  editMessage,
  fullMessage,
  headLoaded,
  headToLoad,
  isCommitShortcut,
  setAmend,
  shownMessage,
  type CommitFormState
} from '../../logic/commit-form'
import { useGitActions } from '../../state/GitActionsProvider'
import { useLayoutActions, useLayoutPaneFiles } from '../../state/LayoutProvider'

const STAGE_BEFORE_COMMIT = NOTHING_STAGED_COMMIT
const IS_MAC = /mac/i.test(navigator.userAgent)

interface CommitFormProps {
  repoPath: string
  busy: boolean
  /** The HEAD commit; null before the first commit, when nothing can be amended. */
  headSha: string | null
  identityReady: boolean
  identityBar: React.ReactNode
  stagedCount: number
  changesCount: number
  mergeInProgress: boolean
  /** Runs a Git action with the pane's busy state, error reporting and refresh. */
  run: (fn: () => Promise<void>, action?: string) => Promise<void>
  onCommitted: () => void
}

/**
 * Message, amend and push options and the Commit button. The message lives here, so typing renders
 * only this form, not the file list beside it. The splitter above sets the message box's resting height;
 * a longer message grows the box up to half the room it shares with the file list.
 */
export function CommitForm({
  repoPath,
  busy,
  headSha,
  identityReady,
  identityBar,
  stagedCount,
  changesCount,
  mergeInProgress,
  run,
  onCommitted
}: CommitFormProps): React.JSX.Element {
  const { pushCurrentBranch, resolveRemoteOutcome } = useGitActions()
  const { commitMessageHeight, setCommitMessageHeight } = useLayoutPaneFiles()
  const { persistLayout } = useLayoutActions()
  const [form, setForm] = useState(() => loadCommitForm(repoPath))
  const message = shownMessage(form, headSha)
  // Set when the splitter makes the box smaller than its message; a new message grows again.
  const [pinned, setPinned] = useState(false)
  const update = (next: CommitFormState): void => {
    saveCommitForm(repoPath, next)
    setForm(next)
    if (!shownMessage(next, headSha)) setPinned(false)
  }

  // Amend over an empty box fills in HEAD's message, and does so again when HEAD moves.
  const wantedHead = headToLoad(form, headSha)
  const [failedHead, setFailedHead] = useState<string | null>(null)
  const onHeadLoaded = useEffectEvent((head: string, text: string) => update(headLoaded(form, head, text)))
  useEffect(() => {
    if (!wantedHead) return
    let cancelled = false
    // Asked for as HEAD: without live watch, the commit the window knows may already be an older one.
    window.gitManager.history.commitDetail(repoPath, 'HEAD').then(
      ({ commit }) => {
        if (!cancelled) onHeadLoaded(wantedHead, fullMessage(commit))
      },
      () => {
        if (!cancelled) setFailedHead(wantedHead)
      }
    )
    return () => {
      cancelled = true
    }
  }, [repoPath, wantedHead])

  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const [contentHeight, setContentHeight] = useState(0)
  const [room, setRoom] = useState(0)

  // Measured before paint, so the box never shows a frame at the old height. The observer catches a
  // narrower column rewrapping the message, and the window or the stash list changing the file list's room.
  useLayoutEffect(() => {
    const el = textareaRef.current
    if (!el) return
    const fileList = el.closest('.changes-sidebar')?.querySelector('.changes-file-list')
    const measure = (): void => {
      const { height, overflowY } = el.style
      const scrollTop = el.scrollTop
      el.style.height = '0px'
      el.style.overflowY = 'hidden'
      // scrollHeight leaves the borders out; the box is sized with them (border-box).
      const needed = el.scrollHeight + el.offsetHeight - el.clientHeight
      el.style.height = height
      el.style.overflowY = overflowY
      el.scrollTop = scrollTop
      setContentHeight(needed)
      // The file list takes whatever the box leaves, so together they always fill the same room.
      if (fileList) setRoom(el.offsetHeight + fileList.clientHeight)
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    if (fileList) ro.observe(fileList)
    return () => ro.disconnect()
  }, [message])

  const boxHeight = commitBoxHeight({
    content: contentHeight,
    resting: commitMessageHeight,
    room,
    pinned
  })
  const canAmend = headSha !== null
  const amend = form.amend && canAmend
  const [pushAfterCommit, setPushAfterCommit] = useState(false)

  // Concluding a merge may legitimately commit no new changes (e.g. every conflict resolved as ours).
  const needsStageBeforeCommit = !amend && !mergeInProgress && stagedCount === 0
  const hint =
    needsStageBeforeCommit && changesCount > 0
      ? STAGE_BEFORE_COMMIT
      : amend
        ? 'Amend the last commit'
        : 'Create a new commit'
  const tooltip = `${hint} (${IS_MAC ? '⌘Enter' : 'Ctrl+Enter'})`
  const canCommit = !busy && Boolean(message.trim()) && identityReady

  const commit = (): void => {
    let pushed: RemoteOpResult | undefined
    void run(async () => {
      if (needsStageBeforeCommit) {
        if (changesCount > 0) throw new Error(STAGE_BEFORE_COMMIT)
        throw new Error('Nothing to commit — the working tree is clean.')
      }
      await window.gitManager.git.commit(repoPath, message.trim(), amend)
      // The commit exists now: clear the form before pushing, which can fail on its own.
      update(draftState(''))
      onCommitted()
      if (pushAfterCommit) {
        try {
          // Same path as Sync → Push: progress and Cancel in the toolbar.
          pushed = await pushCurrentBranch({ afterFetch: true })
        } catch (err) {
          throw new Error(`Committed, but the push failed: ${toErrorMessage(err)}`)
        }
      }
    }, 'commit').then(() => {
      // A rejected push offers a pull or a force push, once this pane is no longer busy.
      if (pushed) void resolveRemoteOutcome(pushed)
    })
  }

  return (
    <>
      <Splitter
        axis="y"
        reverse
        className="splitter-commit-y"
        value={boxHeight}
        min={COMMIT_BOX_MIN}
        max={commitBoxMax(room)}
        onChange={(height) => {
          setCommitMessageHeight(height)
          setPinned(height < contentHeight)
        }}
        onChangeEnd={(height) => persistLayout({ commitMessageHeight: height })}
        title="Resize commit message"
      />
      <div className="changes-commit-form">
        {identityBar}
        {!identityReady && (
          <p className="muted text-sm" style={{ margin: 0 }}>
            Set your name and email before committing.
          </p>
        )}
        {needsStageBeforeCommit && changesCount > 0 && (
          <p className="muted text-sm" style={{ margin: 0 }}>
            Stage files with <strong>Stage</strong> or <strong>Stage all</strong> before committing.
          </p>
        )}
        <textarea
          ref={textareaRef}
          placeholder="Commit message"
          aria-label="Commit message"
          style={{ height: boxHeight }}
          value={message}
          onChange={(e) => update(editMessage(form, headSha, e.target.value))}
          onKeyDown={(e) => {
            if (!isCommitShortcut(e.nativeEvent, IS_MAC)) return
            e.preventDefault()
            if (canCommit) commit()
          }}
        />
        <label className="amend-check row-inline text-sm">
          <input
            type="checkbox"
            checked={amend}
            disabled={!canAmend || busy}
            onChange={(e) => {
              setFailedHead(null)
              update(setAmend(form, e.target.checked))
            }}
          />
          Amend last commit
        </label>
        {amend && (
          <p className="muted text-xs" style={{ margin: 0 }}>
            Replaces HEAD with this message and any staged changes. {RECOVERY_NOTE}
          </p>
        )}
        {amend && wantedHead !== null && failedHead === wantedHead && (
          <p className="commit-amend-error text-xs" role="alert" style={{ margin: 0 }}>
            Could not load the last commit message. Type a new one, or tick Amend again.
          </p>
        )}
        <label className="amend-check row-inline text-sm">
          <input
            type="checkbox"
            checked={pushAfterCommit}
            disabled={busy}
            onChange={(e) => setPushAfterCommit(e.target.checked)}
          />
          Push to remote
        </label>
        <Button
          variant="primary"
          icon={amend ? <Pencil size={16} strokeWidth={1.75} /> : <Check size={16} strokeWidth={1.75} />}
          hint={tooltip}
          title={tooltip}
          aria-keyshortcuts={IS_MAC ? 'Meta+Enter' : 'Control+Enter'}
          disabled={!canCommit}
          onClick={commit}
        >
          {amend ? 'Amend' : 'Commit'}
        </Button>
      </div>
    </>
  )
}
