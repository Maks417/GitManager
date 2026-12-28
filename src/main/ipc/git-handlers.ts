import { ipcMain, shell } from 'electron'
import {
  AddWorktreeRequestSchema,
  SaveRemoteRequestSchema,
  SetUpstreamRequestSchema,
  ApplyPartialRequestSchema,
  CredentialAnswerSchema,
  EditCommitsRequestSchema,
  IpcChannels,
  RecoveryPageRequestSchema,
  RemoteOpRequestSchema,
  ResetModeSchema,
  SequencerStepSchema,
  SetGitIdentityRequestSchema,
  StashFileDiffRequestSchema,
  StashOptionsSchema,
  TagPushRequestSchema
} from '@shared/ipc'
import { z } from 'zod'
import * as git from '../../git-worker/client'
import { probeGit } from '../../git-worker/client'
import { backgroundFetch } from '../background-fetch'
import { credentialPrompts } from '../credential-prompts'
import { recordGitProbe } from '../diagnostics'
import { resolveRepoPath } from '../../git-worker/ops/guards'
import { cancelRemoteOperation, runRemoteOperation, runTagPush } from '../remote-ops'
import { assertSender } from './assert-sender'
import { parseRepoPath, withKnownRepo } from './known-repo'
import {
  NonEmptyStringSchema,
  parsePaths,
  parseRef,
  parseSha,
  parseStashRef
} from './parse'

const optionalString = z.string().optional()
const optionalBool = z.boolean().optional()

export function registerGitHandlers(): void {
  ipcMain.handle(IpcChannels.git.remotes, async (event, repoPath: unknown) => {
    assertSender(event)
    return git.getRemotes(parseRepoPath(repoPath))
  })
  ipcMain.handle(IpcChannels.git.saveRemote, async (event, raw: unknown) => {
    assertSender(event)
    const request = SaveRemoteRequestSchema.parse(raw)
    await git.saveRemote(parseRepoPath(request.repoPath), request)
  })
  ipcMain.handle(IpcChannels.git.removeRemote, async (event, repoPath: unknown, name: unknown) => {
    assertSender(event)
    await git.removeRemote(parseRepoPath(repoPath), NonEmptyStringSchema.parse(name))
  })
  ipcMain.handle(IpcChannels.git.setUpstream, async (event, raw: unknown) => {
    assertSender(event)
    const request = SetUpstreamRequestSchema.parse(raw)
    await git.setUpstream(parseRepoPath(request.repoPath), request)
  })
  ipcMain.handle(IpcChannels.git.recovery, async (event, repoPath: unknown, page: unknown) => {
    assertSender(event)
    return git.getRecoveryEntries(parseRepoPath(repoPath), RecoveryPageRequestSchema.optional().parse(page))
  })
  ipcMain.handle(IpcChannels.git.restoreRecovery, async (event, repoPath: unknown, id: unknown) => {
    assertSender(event)
    await git.restoreRecovery(parseRepoPath(repoPath), NonEmptyStringSchema.parse(id))
  })
  ipcMain.handle(IpcChannels.git.deleteRecovery, async (event, repoPath: unknown, id: unknown) => {
    assertSender(event)
    await git.deleteRecovery(parseRepoPath(repoPath), NonEmptyStringSchema.parse(id))
  })
  ipcMain.handle(IpcChannels.git.probe, async (event) => {
    assertSender(event)
    const probe = await probeGit()
    recordGitProbe(probe)
    return probe
  })

  ipcMain.handle(IpcChannels.git.stage, async (event, repoPath: unknown, paths: unknown) => {
    assertSender(event)
    await git.stagePaths(parseRepoPath(repoPath), parsePaths(paths))
  })
  ipcMain.handle(IpcChannels.git.unstage, async (event, repoPath: unknown, paths: unknown) => {
    assertSender(event)
    await git.unstagePaths(parseRepoPath(repoPath), parsePaths(paths))
  })
  ipcMain.handle(IpcChannels.git.applyPartial, async (event, raw: unknown) => {
    assertSender(event)
    const request = ApplyPartialRequestSchema.parse(raw)
    await git.applyPartial(parseRepoPath(request.repoPath), request)
  })
  ipcMain.handle(
    IpcChannels.git.commit,
    async (event, repoPath: unknown, message: unknown, amend?: unknown) => {
      assertSender(event)
      return git.commit(
        parseRepoPath(repoPath),
        NonEmptyStringSchema.parse(message),
        optionalBool.parse(amend)
      )
    }
  )
  ipcMain.handle(IpcChannels.git.fetch, async (event, raw: unknown) => {
    assertSender(event)
    return runRemoteOperation(event.sender, 'fetch', withKnownRepo(RemoteOpRequestSchema.parse(raw)))
  })
  ipcMain.handle(IpcChannels.git.pull, async (event, raw: unknown) => {
    assertSender(event)
    return runRemoteOperation(event.sender, 'pull', withKnownRepo(RemoteOpRequestSchema.parse(raw)))
  })
  ipcMain.handle(IpcChannels.git.push, async (event, raw: unknown) => {
    assertSender(event)
    return runRemoteOperation(event.sender, 'push', withKnownRepo(RemoteOpRequestSchema.parse(raw)))
  })
  ipcMain.handle(IpcChannels.git.cancelOperation, async (event, opId: unknown) => {
    assertSender(event)
    cancelRemoteOperation(RemoteOpRequestSchema.shape.opId.parse(opId))
  })
  ipcMain.handle(IpcChannels.git.backgroundFetch, async (event, repoPath: unknown) => {
    assertSender(event)
    return backgroundFetch.setRepository(event.sender, repoPath === null ? null : parseRepoPath(repoPath))
  })
  ipcMain.handle(IpcChannels.git.answerCredential, async (event, raw: unknown) => {
    assertSender(event)
    credentialPrompts.answer(event.sender, CredentialAnswerSchema.parse(raw))
  })
  ipcMain.handle(IpcChannels.git.stopLong, async (event, repoPath: unknown) => {
    assertSender(event)
    return git.stopLongGit(parseRepoPath(repoPath))
  })
  ipcMain.handle(IpcChannels.git.checkout, async (event, repoPath: unknown, ref: unknown) => {
    assertSender(event)
    await git.checkoutRef(parseRepoPath(repoPath), parseRef(ref))
  })
  ipcMain.handle(
    IpcChannels.git.checkoutRemoteBranch,
    async (event, repoPath: unknown, remoteRef: unknown) => {
      assertSender(event)
      await git.checkoutRemoteBranch(parseRepoPath(repoPath), parseRef(remoteRef))
    }
  )
  ipcMain.handle(
    IpcChannels.git.createBranch,
    async (event, repoPath: unknown, name: unknown, checkout?: unknown, startPoint?: unknown) => {
      assertSender(event)
      await git.createBranch(
        parseRepoPath(repoPath),
        parseRef(name),
        optionalBool.parse(checkout) ?? true,
        startPoint === undefined || startPoint === null ? undefined : parseRef(startPoint)
      )
    }
  )
  ipcMain.handle(IpcChannels.git.renameBranch, async (event, repoPath: unknown, name: unknown, newName: unknown) => {
    assertSender(event)
    await git.renameBranch(parseRepoPath(repoPath), parseRef(name), NonEmptyStringSchema.parse(newName))
  })
  ipcMain.handle(
    IpcChannels.git.deleteBranch,
    async (event, repoPath: unknown, name: unknown, force?: unknown) => {
      assertSender(event)
      await git.deleteBranch(parseRepoPath(repoPath), parseRef(name), optionalBool.parse(force) ?? false)
    }
  )
  ipcMain.handle(IpcChannels.git.worktreeList, async (event, repoPath: unknown) => {
    assertSender(event)
    return git.listWorktreeItems(parseRepoPath(repoPath))
  })
  ipcMain.handle(IpcChannels.git.worktreeAdd, async (event, raw: unknown) => {
    assertSender(event)
    const { repoPath, ...request } = AddWorktreeRequestSchema.parse(raw)
    return git.addWorktree(parseRepoPath(repoPath), request)
  })
  ipcMain.handle(
    IpcChannels.git.worktreeRemove,
    async (event, repoPath: unknown, path: unknown, force?: unknown) => {
      assertSender(event)
      await git.removeWorktree(parseRepoPath(repoPath), NonEmptyStringSchema.parse(path), optionalBool.parse(force) ?? false)
    }
  )
  ipcMain.handle(
    IpcChannels.git.worktreeLock,
    async (event, repoPath: unknown, path: unknown, reason?: unknown) => {
      assertSender(event)
      await git.lockWorktree(parseRepoPath(repoPath), NonEmptyStringSchema.parse(path), optionalString.parse(reason))
    }
  )
  ipcMain.handle(IpcChannels.git.worktreeUnlock, async (event, repoPath: unknown, path: unknown) => {
    assertSender(event)
    await git.unlockWorktree(parseRepoPath(repoPath), NonEmptyStringSchema.parse(path))
  })
  ipcMain.handle(IpcChannels.git.worktreePrune, async (event, repoPath: unknown) => {
    assertSender(event)
    return git.pruneMissingWorktrees(parseRepoPath(repoPath))
  })
  ipcMain.handle(IpcChannels.git.merge, async (event, repoPath: unknown, ref: unknown) => {
    assertSender(event)
    return git.mergeRef(parseRepoPath(repoPath), parseRef(ref))
  })
  ipcMain.handle(IpcChannels.git.rebase, async (event, repoPath: unknown, upstream: unknown) => {
    assertSender(event)
    return git.rebaseOnto(parseRepoPath(repoPath), parseRef(upstream))
  })
  ipcMain.handle(IpcChannels.git.rebaseContinue, async (event, repoPath: unknown) => {
    assertSender(event)
    return git.rebaseContinue(parseRepoPath(repoPath))
  })
  ipcMain.handle(IpcChannels.git.rebaseAbort, async (event, repoPath: unknown) => {
    assertSender(event)
    await git.rebaseAbort(parseRepoPath(repoPath))
  })
  ipcMain.handle(IpcChannels.git.rebaseInProgress, async (event, repoPath: unknown) => {
    assertSender(event)
    return git.isRebaseInProgress(parseRepoPath(repoPath))
  })
  ipcMain.handle(IpcChannels.git.rebaseSkip, async (event, repoPath: unknown) => {
    assertSender(event)
    return git.rebaseSkip(parseRepoPath(repoPath))
  })
  ipcMain.handle(IpcChannels.git.editableCommits, async (event, repoPath: unknown, from: unknown) => {
    assertSender(event)
    return git.getEditableCommits(parseRepoPath(repoPath), parseSha(from))
  })
  ipcMain.handle(IpcChannels.git.editCommits, async (event, raw: unknown) => {
    assertSender(event)
    const { repoPath, ...request } = EditCommitsRequestSchema.parse(raw)
    return git.editCommits(parseRepoPath(repoPath), request)
  })
  ipcMain.handle(IpcChannels.git.mergeAbort, async (event, repoPath: unknown) => {
    assertSender(event)
    await git.mergeAbort(parseRepoPath(repoPath))
  })
  ipcMain.handle(IpcChannels.git.mergeInProgress, async (event, repoPath: unknown) => {
    assertSender(event)
    return git.isMergeInProgress(parseRepoPath(repoPath))
  })
  ipcMain.handle(IpcChannels.git.cherryPick, async (event, repoPath: unknown, sha: unknown) => {
    assertSender(event)
    return git.cherryPickCommit(parseRepoPath(repoPath), parseRef(sha))
  })
  ipcMain.handle(IpcChannels.git.revert, async (event, repoPath: unknown, sha: unknown) => {
    assertSender(event)
    return git.revertCommit(parseRepoPath(repoPath), parseRef(sha))
  })
  ipcMain.handle(IpcChannels.git.sequencerOp, async (event, repoPath: unknown) => {
    assertSender(event)
    return git.getSequencerOp(parseRepoPath(repoPath))
  })
  ipcMain.handle(IpcChannels.git.sequencerStep, async (event, repoPath: unknown, step: unknown) => {
    assertSender(event)
    return git.sequencerStep(parseRepoPath(repoPath), SequencerStepSchema.parse(step))
  })
  ipcMain.handle(IpcChannels.git.commitsAfter, async (event, repoPath: unknown, sha: unknown) => {
    assertSender(event)
    return git.countCommitsAfter(parseRepoPath(repoPath), parseRef(sha))
  })
  ipcMain.handle(IpcChannels.git.reset, async (event, repoPath: unknown, sha: unknown, mode: unknown) => {
    assertSender(event)
    await git.resetToCommit(parseRepoPath(repoPath), parseRef(sha), ResetModeSchema.parse(mode))
  })
  ipcMain.handle(
    IpcChannels.git.createTag,
    async (event, repoPath: unknown, name: unknown, sha: unknown, message?: unknown) => {
      assertSender(event)
      await git.createTag(parseRepoPath(repoPath), parseRef(name), parseRef(sha), optionalString.parse(message))
    }
  )
  ipcMain.handle(IpcChannels.git.deleteTag, async (event, repoPath: unknown, name: unknown) => {
    assertSender(event)
    await git.deleteTag(parseRepoPath(repoPath), parseRef(name))
  })
  ipcMain.handle(IpcChannels.git.pushTag, async (event, raw: unknown) => {
    assertSender(event)
    return runTagPush(event.sender, withKnownRepo(TagPushRequestSchema.parse(raw)))
  })
  ipcMain.handle(IpcChannels.git.stash, async (event, repoPath: unknown, message?: unknown, options?: unknown) => {
    assertSender(event)
    await git.stashSave(
      parseRepoPath(repoPath),
      optionalString.parse(message),
      StashOptionsSchema.optional().parse(options)
    )
  })
  ipcMain.handle(IpcChannels.git.stashList, async (event, repoPath: unknown) => {
    assertSender(event)
    return git.listStashes(parseRepoPath(repoPath))
  })
  ipcMain.handle(IpcChannels.git.stashFiles, async (event, repoPath: unknown, ref: unknown, sha: unknown) => {
    assertSender(event)
    return git.getStashFiles(parseRepoPath(repoPath), parseStashRef(ref), parseSha(sha))
  })
  ipcMain.handle(IpcChannels.git.stashFileDiff, async (event, raw: unknown) => {
    assertSender(event)
    const request = withKnownRepo(StashFileDiffRequestSchema.parse(raw))
    return git.getStashFileDiff(request.repoPath, request)
  })
  ipcMain.handle(IpcChannels.git.stashApply, async (event, repoPath: unknown, ref: unknown, sha: unknown) => {
    assertSender(event)
    await git.stashApply(parseRepoPath(repoPath), parseStashRef(ref), parseSha(sha))
  })
  ipcMain.handle(IpcChannels.git.stashPop, async (event, repoPath: unknown, ref: unknown, sha: unknown) => {
    assertSender(event)
    await git.stashPop(parseRepoPath(repoPath), parseStashRef(ref), parseSha(sha))
  })
  ipcMain.handle(IpcChannels.git.stashDrop, async (event, repoPath: unknown, ref: unknown, sha: unknown) => {
    assertSender(event)
    await git.stashDrop(parseRepoPath(repoPath), parseStashRef(ref), parseSha(sha))
  })
  ipcMain.handle(IpcChannels.git.discard, async (event, repoPath: unknown, paths: unknown) => {
    assertSender(event)
    const root = parseRepoPath(repoPath)
    const plan = await git.planDiscard(root, parsePaths(paths))
    if (plan.conflicted.length > 0) {
      throw new Error(`Resolve conflicts before discarding: ${plan.conflicted.join(', ')}`)
    }
    // Untracked files have no other copy anywhere: move them to the Trash, never delete them.
    const toTrash = async (untracked: string[]): Promise<void> => {
      for (const path of untracked) await shell.trashItem(resolveRepoPath(root, path))
    }
    await toTrash(plan.inTheWay)
    await git.restoreWorktree(root, plan.restore)
    await toTrash(plan.remove)
  })
  ipcMain.handle(IpcChannels.git.getIdentity, async (event, repoPath: unknown) => {
    assertSender(event)
    return git.getGitIdentity(parseRepoPath(repoPath))
  })
  ipcMain.handle(IpcChannels.git.setIdentity, async (event, raw: unknown) => {
    assertSender(event)
    const req = SetGitIdentityRequestSchema.parse(raw)
    return git.setGitIdentity(parseRepoPath(req.repoPath), req.name, req.email, req.scope)
  })
}
