import type { WebContents } from 'electron'
import {
  IpcChannels,
  type CloneResult,
  type GitProgress,
  type RemoteOpKind,
  type RemoteOpRequest,
  type RemoteOpResult,
  type RemoteProgress,
  type TagPushRequest
} from '@shared/ipc'
import { ensureCommitGraph, runCancellableOp } from '../git-worker/client'
import type { CancellableGitMethod } from '../git-worker/method-registry'
import { credentialPrompts, remotesOf, type CredentialSubject } from './credential-prompts'

const METHODS = { fetch: 'fetchRemote', pull: 'pullRemote', push: 'pushRemote' } as const

/** Cancel functions of the operations that are running, by the id the renderer chose. */
const running = new Map<string, () => void>()

export interface RemoteOpBehaviour {
  /**
   * False for work nobody started by hand: the operation never opens a sign-in dialog. Connected accounts and Git's
   * credential helpers still answer; a sign-in that needs more fails with SIGN_IN_NEEDED (`@shared/credentials`).
   */
  interactive?: boolean
}

/** Runs a cancellable operation, sending its progress and sign-in questions only to the window that started it. */
async function runTracked<T>(
  sender: WebContents,
  opId: string,
  method: CancellableGitMethod,
  args: unknown[],
  { remotes, ...subject }: CredentialSubject,
  { interactive = true }: RemoteOpBehaviour = {}
): Promise<T> {
  if (running.has(opId)) throw new Error('This operation id is already in use')
  const onProgress = (progress: RemoteProgress): void => {
    if (sender.isDestroyed()) return
    const event: GitProgress = { ...progress, ...subject, opId }
    sender.send(IpcChannels.git.onProgress, event)
  }
  const credentials = credentialPrompts.forOperation(sender, { ...subject, remotes }, interactive)
  const operation = runCancellableOp<T>(method, args, onProgress, credentials)
  running.set(opId, operation.cancel)
  try {
    return await operation.promise
  } finally {
    running.delete(opId)
  }
}

/** Run a fetch, pull or push, sending its progress only to the window that started it. */
export function runRemoteOperation(
  sender: WebContents,
  kind: RemoteOpKind,
  request: RemoteOpRequest,
  behaviour: RemoteOpBehaviour = {}
): Promise<RemoteOpResult> {
  const subject: CredentialSubject = { repoPath: request.repoPath, kind, remotes: remotesOf(request.repoPath) }
  if (request.remote !== undefined || request.targetBranch !== undefined || request.setUpstream !== undefined || request.expectedBranch !== undefined) {
    if (kind !== 'push' || request.force || !request.remote || !request.targetBranch) {
      throw new Error('Publishing requires a remote and destination branch, without force push.')
    }
    return runTracked(sender, request.opId, 'publishBranch', [request.repoPath, request.remote, request.targetBranch, request.setUpstream ?? true, request.expectedBranch], subject, behaviour)
  }
  const method = kind === 'push' && request.force ? 'forcePushRemote' : METHODS[kind]
  const result = runTracked<RemoteOpResult>(sender, request.opId, method, [request.repoPath], subject, behaviour)
  if (kind !== 'push') {
    // Fetched commits join the commit-graph, so history stays fast after large fetches.
    // A failure is reported to the caller, which awaits `result` itself.
    void result.then(() => ensureCommitGraph(request.repoPath, { afterFetch: true }), () => undefined)
  }
  return result
}

/** Push one tag (or delete it on the remote), shown and cancelled like a push. */
export function runTagPush(sender: WebContents, request: TagPushRequest): Promise<RemoteOpResult> {
  return runTracked(sender, request.opId, 'pushTag', [request.repoPath, request.tag, request.remove ?? false], {
    repoPath: request.repoPath,
    kind: 'push',
    remotes: remotesOf(request.repoPath)
  })
}

/** Clone `url` into `target` with progress; cancelling removes the partly cloned folder. */
export function runCloneOperation(
  sender: WebContents,
  request: { opId: string; url: string; target: string }
): Promise<CloneResult> {
  return runTracked(sender, request.opId, 'cloneRepository', [request.url, request.target], {
    repoPath: request.target,
    kind: 'clone',
    remotes: async () => [{ name: '', urls: [request.url] }]
  })
}

/** Unknown or finished ids are ignored: the operation may have ended just before the cancel arrived. */
export function cancelRemoteOperation(opId: string): void {
  running.get(opId)?.()
}
