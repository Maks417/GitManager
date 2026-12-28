import { ipcMain } from 'electron'
import { z } from 'zod'
import {
  CompareRequestSchema,
  CompareDiffRequestSchema,
  DiffRequestSchema,
  HistoryQuerySchema,
  IpcChannels,
  WorkingTreeDiffRequestSchema
} from '@shared/ipc'
import * as git from '../../git-worker/client'
import { assertSender } from './assert-sender'
import { parseRepoPath, withKnownRepo } from './known-repo'
import { NonEmptyStringSchema, parseRef } from './parse'

export function registerHistoryHandlers(): void {
  ipcMain.handle(IpcChannels.history.compare, async (event, raw: unknown) => {
    assertSender(event)
    const request = CompareRequestSchema.parse(raw)
    return git.compareRefs(parseRepoPath(request.repoPath), request)
  })
  ipcMain.handle(IpcChannels.history.compareDiff, async (event, raw: unknown) => {
    assertSender(event)
    const request = CompareDiffRequestSchema.parse(raw)
    return git.getComparisonDiff(parseRepoPath(request.repoPath), request)
  })
  ipcMain.handle(IpcChannels.history.load, async (event, raw: unknown) => {
    assertSender(event)
    const query = withKnownRepo(HistoryQuerySchema.parse(raw))
    const page = await git.loadHistory(query)
    // A repository without a commit-graph reads its whole history for every page; write one in the background.
    // Best effort: without it history is only slower, and the worker logs why it failed.
    if (!query.skip) void git.ensureCommitGraph(query.repoPath).catch(() => undefined)
    return page
  })

  ipcMain.handle(IpcChannels.history.commitDetail, async (event, repoPath: unknown, sha: unknown) => {
    assertSender(event)
    // Each window shows one commit, file diff and work-tree diff: an older request still queued is dropped.
    return git.invokeNewest(`commitDetail:${event.sender.id}`, 'getCommitDetail', parseRepoPath(repoPath), parseRef(sha))
  })

  ipcMain.handle(IpcChannels.history.fileDiff, async (event, raw: unknown) => {
    assertSender(event)
    const req = DiffRequestSchema.parse(raw)
    return git.invokeNewest(
      `fileDiff:${event.sender.id}`,
      'getFileDiff',
      parseRepoPath(req.repoPath),
      req.sha,
      req.path,
      req.parentIndex,
      req.oldPath,
      req.parentSha
    )
  })

  ipcMain.handle(IpcChannels.history.workingTreeDiff, async (event, raw: unknown) => {
    assertSender(event)
    const req = WorkingTreeDiffRequestSchema.parse(raw)
    return git.invokeNewest(`workingTreeDiff:${event.sender.id}`, 'getWorkingTreeDiff', parseRepoPath(req.repoPath), req.path, req.side)
  })

  ipcMain.handle(IpcChannels.history.fileHistory, async (event, repoPath: unknown, path: unknown, skip?: unknown) => {
    assertSender(event)
    return git.getFileHistory(
      parseRepoPath(repoPath),
      NonEmptyStringSchema.parse(path),
      z.number().int().min(0).optional().parse(skip)
    )
  })

  ipcMain.handle(IpcChannels.history.blame, async (event, repoPath: unknown, path: unknown, rev?: unknown) => {
    assertSender(event)
    return git.getBlame(
      parseRepoPath(repoPath),
      NonEmptyStringSchema.parse(path),
      rev === undefined || rev === null ? undefined : parseRef(rev)
    )
  })

  ipcMain.handle(IpcChannels.history.workTreeFile, async (event, repoPath: unknown, path: unknown) => {
    assertSender(event)
    return git.getWorkTreeFile(parseRepoPath(repoPath), NonEmptyStringSchema.parse(path))
  })
}
