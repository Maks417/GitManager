import { useMemo, useState } from 'react'
import type React from 'react'
import type { ConflictSide } from '@shared/ipc'
import { hasUnresolvedMarkers, locateRegions, parseConflictMarkers } from '@merge-core/conflict'
import { OperationBar } from '../../components/OperationBar'
import { Banner, Modal } from '../../components/ui'
import {
  confirmDiscardMergeEdits,
  confirmLeaveMergeEdits,
  confirmResetMergeResult,
  confirmResolveByDeleting
} from '../../lib/copy'
import { IS_MAC } from '../../lib/platform'
import { useAsyncAction } from '../../lib/useAsyncAction'
import { isSaveShortcut } from '../../logic/shortcuts'
import { useConfirm } from '../../state/ConfirmProvider'
import { useDialogActions } from '../../state/DialogsProvider'
import { useGitActions } from '../../state/GitActionsProvider'
import { useActiveRepo, useSession, useSessionActions } from '../../state/RepoSessionProvider'
import { MergeFileButtons } from './MergeFileButtons'
import { MergeFooter } from './MergeFooter'
import { MergePanes } from './MergePanes'
import { MergeToolbar } from './MergeToolbar'
import { useConflictMarks } from './useConflictMarks'
import { useConflictNavigation } from './useConflictNavigation'
import { useLinkedScroll } from './useLinkedScroll'
import { useMergeFiles, type ForFile } from './useMergeFiles'
import { usePaneEditors } from './usePaneEditors'

const dialogStyle: React.CSSProperties = {
  width: '98vw',
  height: '95vh',
  maxWidth: 'none',
  display: 'flex',
  flexDirection: 'column'
}

/** More conflicted files than this are listed in a column beside the editors instead of a row above them. */
const FILE_ROW_MAX = 4

export function MergeEditorModal(): React.JSX.Element {
  const repoPath = useActiveRepo().path
  const { rebaseInProgress, mergeInProgress, sequencerOp } = useSession()
  const { afterGitMutation } = useSessionActions()
  const { closeDialog } = useDialogActions()
  const { rebaseContinue, rebaseSkip, rebaseAbort, mergeAbort, sequencerStep } = useGitActions()
  const confirm = useConfirm()
  const onClose = (): void => closeDialog('mergeEditor')
  const editorKind = rebaseInProgress
    ? 'Rebase'
    : sequencerOp === 'cherry-pick'
      ? 'Cherry-pick'
      : sequencerOp === 'revert'
        ? 'Revert'
        : 'Merge'

  const { busy, error, setError, run } = useAsyncAction()
  const {
    files,
    doneFiles,
    setDoneFiles,
    conflictCounts,
    activePath,
    setActivePath,
    fileKey,
    sides,
    sidesLoading,
    loadFiles
  } = useMergeFiles(repoPath, setError)
  const { editors, mounts, onEditorMount } = usePaneEditors()
  const [syncScroll, setSyncScroll] = useState(true)
  const [showBase, setShowBase] = useState(false)
  // Kept with the load they belong to, as the sides are.
  const [edited, setEdited] = useState<ForFile<string> | null>(null)
  const [chosenRegion, setChosenRegion] = useState<ForFile<number> | null>(null)
  /** The load whose save was refused for its conflict markers. */
  const [refusedKey, setRefusedKey] = useState<string | null>(null)

  const result = edited?.key === fileKey ? edited.value : (sides?.result ?? '')
  const dirty = Boolean(sides && edited?.key === fileKey && edited.value !== sides.result)
  // Gone once it no longer applies: the markers are resolved, or another file is open.
  const markersLeft = refusedKey !== null && refusedKey === fileKey && hasUnresolvedMarkers(result)
  const setResult = (text: string): void => {
    if (fileKey !== null) setEdited({ key: fileKey, value: text })
  }

  // Regions always come from the current text, so manual edits never leave stale line ranges.
  const regions = useMemo(() => parseConflictMarkers(result), [result])
  const anchors = useMemo(
    () => (sides ? locateRegions(result, regions, sides.ours, sides.theirs) : []),
    [result, regions, sides]
  )
  // Ids number the regions in order, so after a resolution the same index is the next conflict.
  const activeIndex = regions.length === 0 ? -1 : Math.min(chosenRegion?.key === fileKey ? chosenRegion.value : 0, regions.length - 1)
  const activeRegion = activeIndex >= 0 ? (regions[activeIndex] ?? null) : null
  const setActiveIndex = (index: number): void => {
    if (fileKey !== null) setChosenRegion({ key: fileKey, value: index })
  }

  const activeFile = files.find((f) => f.path === activePath)
  const textEditable = Boolean(sides && !sides.binary && !sides.tooLarge && !sides.notUtf8 && !sides.submodule && !sides.lfs)
  const oneSideDeleted = Boolean(activeFile && (!activeFile.hasOurs || !activeFile.hasTheirs))
  // Decided by the sides as loaded, not by the result being edited, so colors never switch off mid-edit.
  const longestSide = Math.max(sides?.ours.length ?? 0, sides?.theirs.length ?? 0, sides?.result.length ?? 0)

  // The hooks' effects run in this order: go to the conflict, then decorate, then line the panes up.
  const { goToConflict, acceptRegion, revealAfterNextEdit } = useConflictNavigation({
    editors,
    mounts,
    fileKey,
    sides,
    result,
    setResult,
    regions,
    anchors,
    activeIndex,
    setActiveIndex,
    syncScroll
  })
  useConflictMarks({
    editors,
    mounts,
    sides,
    regions,
    anchors,
    activeIndex,
    activeRegion,
    setActiveIndex,
    acceptRegion,
    showBase
  })
  useLinkedScroll({ editors, mounts, sides, result, regions, anchors, syncScroll, showBase })

  const resetResult = async (): Promise<void> => {
    if (!sides || !activePath) return
    if (!(await confirm(confirmResetMergeResult(activePath)))) return
    setResult(sides.result)
    setRefusedKey(null)
    setActiveIndex(0)
    revealAfterNextEdit()
  }

  const openFile = async (path: string): Promise<void> => {
    if (path === activePath) return
    if (dirty && activePath && !(await confirm(confirmLeaveMergeEdits(activePath)))) return
    // Dropped, not only hidden: coming back shows the file as Git has it. Messages were about the file left, too.
    setEdited(null)
    setRefusedKey(null)
    setError(null)
    setActivePath(path)
  }

  /** False when the open file has unsaved edits and the user wants to keep them. */
  const mayDiscardEdits = async (): Promise<boolean> =>
    !dirty || !activePath || (await confirm(confirmDiscardMergeEdits(activePath)))

  const requestClose = async (): Promise<void> => {
    if (await mayDiscardEdits()) onClose()
  }

  /** Continue or skip: both load the conflicts again or close the editor, which drops unsaved edits. */
  const runStep = async (step: () => Promise<void>): Promise<void> => {
    if (!(await mayDiscardEdits())) return
    await run(async () => {
      await step()
      await loadFiles()
    })
  }

  const afterResolved = async (path: string): Promise<void> => {
    setDoneFiles((done) => (done.includes(path) ? done : [...done, path]))
    const remaining = await loadFiles()
    await afterGitMutation({ history: 'full' })
    // While rebasing, cherry-picking or reverting, stay open so the user can continue from here.
    if (remaining.length === 0 && !rebaseInProgress && !sequencerOp) onClose()
  }

  const canSave = !busy && !sidesLoading && activePath !== null && textEditable
  const save = (): void => {
    if (!canSave || !activePath) return
    if (hasUnresolvedMarkers(result)) {
      setError(null)
      setRefusedKey(fileKey)
      return
    }
    const path = activePath
    const bom = sides?.bom ?? ''
    void run(async () => {
      await window.gitManager.merge.saveResult(repoPath, path, bom + result)
      await afterResolved(path)
    })
  }

  const takeSide = async (side: ConflictSide): Promise<void> => {
    if (!activePath) return
    const path = activePath
    if (!(await mayDiscardEdits())) return
    const deletes = side === 'ours' ? !activeFile?.hasOurs : !activeFile?.hasTheirs
    if (deletes && !(await confirm(confirmResolveByDeleting(path)))) return
    void run(async () => {
      await window.gitManager.merge.resolveSide(repoPath, path, side)
      await afterResolved(path)
    })
  }

  // Wherever the focus is in the dialog. F7 / Shift+F7: next / previous conflict. Ctrl+S: the Save button.
  const onShortcut = (e: KeyboardEvent): void => {
    if (isSaveShortcut(e, IS_MAC)) {
      e.preventDefault()
      e.stopPropagation()
      if (!e.repeat) save()
      return
    }
    if (e.key !== 'F7' || e.ctrlKey || e.altKey || e.metaKey) return
    e.preventDefault()
    goToConflict(activeIndex + (e.shiftKey ? -1 : 1))
  }

  const listFilesBeside = files.length + doneFiles.length > FILE_ROW_MAX
  const fileButtons = (
    <MergeFileButtons
      files={files}
      doneFiles={doneFiles}
      activePath={activePath}
      activeCount={sides ? regions.length : null}
      conflictCounts={conflictCounts}
      onOpen={(path) => void openFile(path)}
    />
  )

  return (
    <Modal
      title={`${editorKind} editor — ${activePath || 'no conflicts'}`}
      onClose={() => void requestClose()}
      // Escape or a stray click must not throw away unsaved edits in the result.
      dismissible={false}
      onShortcut={onShortcut}
      className="merge-editor-modal"
      bodyClassName="merge-editor-body"
      style={dialogStyle}
      footer={
        <MergeFooter
          activeFile={activeFile}
          canTakeSide={!busy && !sidesLoading && Boolean(activePath)}
          canSave={canSave}
          onTakeSide={(side) => void takeSide(side)}
          onClose={() => void requestClose()}
          onSave={save}
        />
      }
    >
      {error && <Banner>{error}</Banner>}
      {markersLeft && <Banner>Resolve all conflict markers before saving.</Banner>}
      {oneSideDeleted && textEditable && (
        <Banner tone="info">
          One side deleted this file. Save &amp; stage keeps the version below; taking the deleting
          side removes the file.
        </Banner>
      )}
      {rebaseInProgress ? (
        <OperationBar
          kind="rebase"
          busy={busy}
          // Each step refreshes the repository and closes this editor once no conflicts remain.
          onContinue={() => runStep(rebaseContinue)}
          onSkip={() => runStep(rebaseSkip)}
          onAbort={() =>
            run(async () => {
              await rebaseAbort()
              onClose()
            })
          }
        />
      ) : mergeInProgress ? (
        <OperationBar
          kind="merge"
          busy={busy}
          onAbort={() =>
            run(async () => {
              await mergeAbort()
              onClose()
            })
          }
        />
      ) : sequencerOp ? (
        <OperationBar
          kind={sequencerOp}
          busy={busy}
          onContinue={() => runStep(() => sequencerStep('continue'))}
          onSkip={() => runStep(() => sequencerStep('skip'))}
          onAbort={() =>
            run(async () => {
              await sequencerStep('abort')
              onClose()
            })
          }
        />
      ) : null}
      {!listFilesBeside && <div className="conflict-list">{fileButtons}</div>}
      <MergeToolbar
        textEditable={textEditable}
        conflictCount={regions.length}
        activeIndex={activeIndex}
        dirty={dirty}
        longestSide={longestSide}
        hasBase={Boolean(activeFile?.hasBase)}
        showBase={showBase}
        syncScroll={syncScroll}
        onGoToConflict={goToConflict}
        onAccept={acceptRegion}
        onStartOver={() => void resetResult()}
        onShowBase={setShowBase}
        onSyncScroll={setSyncScroll}
      />
      <div className={`merge-main${listFilesBeside ? ' with-files' : ''}`}>
        {listFilesBeside && <nav className="merge-file-list" aria-label="Conflicted files">{fileButtons}</nav>}
        <MergePanes
          activePath={activePath}
          activeFile={activeFile}
          sides={sides}
          textEditable={textEditable}
          longestSide={longestSide}
          result={result}
          setResult={setResult}
          dirty={dirty}
          regions={regions}
          showBase={showBase}
          rebaseInProgress={rebaseInProgress}
          onEditorMount={onEditorMount}
        />
      </div>
    </Modal>
  )
}
