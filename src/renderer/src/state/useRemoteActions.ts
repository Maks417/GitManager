import { useCallback, useEffect, useRef, useState } from 'react'
import type { BranchInfo, ProviderAccount, RemoteBranchInfo, RemoteOpKind, RemoteOpResult } from '@shared/ipc'
import { useLatestRef } from '../hooks/useLatestRef'
import { chooseMergeOrRebase, choosePullOrForcePush } from '../lib/copy'
import { sameRepoPath } from '../lib/paths'
import { runWithBusy } from '../lib/useAsyncAction'
import { errorSource } from '../logic/error-queue'
import { pushedTo, remoteDoneText } from '../logic/remote-done'
import { requestPageFor } from '../logic/request-page'
import type { Choose } from './ConfirmProvider'
import type { DialogActions } from './DialogsProvider'
import type { GitActionDeps, GitActions, RemoteOpOptions, RemoteOpState } from './git-action-types'

type RemoteDeps = Omit<GitActionDeps, 'openDialog'> &
  Pick<DialogActions, 'openBranchDialog'> &
  Pick<GitActions, 'runMergeOrRebase'> & {
    currentBranch: BranchInfo | null
    remoteBranches: readonly RemoteBranchInfo[]
    accounts: readonly ProviderAccount[]
    openLink: (url: string) => void
    choose: Choose
  }

type RemoteActions = Pick<
  GitActions,
  'runRemote' | 'cancelRemote' | 'pushCurrentBranch' | 'resolveRemoteOutcome' | 'runSync' | 'pushTag'
> & { remoteOp: RemoteOpState | null }

/**
 * One fetch, pull or push at a time: the menu and the commit pane can start one while another runs, and a
 * push that starts before a pull has moved the branch pushes the wrong commits.
 */
function remoteOpRunningMessage(op: RemoteOpState): string {
  return `A ${op.kind} of ${op.repoName} is still running. Wait for it to finish or cancel it, then try again.`
}

/** Everything that talks to a remote, with its progress in the toolbar. */
export function useRemoteActions({
  currentBranch,
  remoteBranches,
  accounts,
  openLink,
  setBusy,
  setError,
  notify,
  getActiveRepo,
  afterGitMutation,
  openBranchDialog,
  choose,
  runMergeOrRebase
}: RemoteDeps): RemoteActions {
  const currentBranchRef = useLatestRef(currentBranch)
  const remoteBranchesRef = useLatestRef(remoteBranches)
  const accountsRef = useLatestRef(accounts)
  const [remoteOp, setRemoteOp] = useState<RemoteOpState | null>(null)
  // Set the moment an operation starts, before any render, so a second one cannot start alongside it.
  const remoteOpRef = useRef<RemoteOpState | null>(null)
  /** Called when no operation runs any more. */
  const idleWaitersRef = useRef<(() => void)[]>([])

  const publishRemoteOp = useCallback((next: RemoteOpState | null): void => {
    remoteOpRef.current = next
    setRemoteOp(next)
    if (next === null) for (const resolve of idleWaitersRef.current.splice(0)) resolve()
  }, [])

  useEffect(() => {
    if (!window.gitManager?.git?.onProgress) return
    return window.gitManager.git.onProgress((progress) => {
      const current = remoteOpRef.current
      if (current?.opId !== progress.opId) return
      publishRemoteOp({ ...current, phase: progress.phase, percent: progress.percent, cancellable: progress.cancellable })
    })
  }, [publishRemoteOp])

  const runRemote = useCallback(
    async (
      kind: RemoteOpKind,
      options: RemoteOpOptions = {},
      branch: BranchInfo | null = currentBranchRef.current
    ): Promise<RemoteOpResult> => {
      const repo = getActiveRepo()
      if (!repo) throw new Error('No repository is open.')
      const running = remoteOpRef.current
      if (running) throw new Error(remoteOpRunningMessage(running))
      // Those of this repository: another one may be open by the time the push is done.
      const remoteBranches = remoteBranchesRef.current
      const opId = crypto.randomUUID()
      publishRemoteOp({ opId, kind, repoName: repo.name, phase: null, percent: null, cancellable: true, cancelling: false })
      try {
        const result = await window.gitManager.git[kind]({ repoPath: repo.path, opId, ...options })
        if (result.outcome !== 'cancelled') {
          // Also after a rejected push or a diverged pull, which ask what to do next: the earlier failure is over.
          setError(null, errorSource(kind, repo.path))
          // A pull starts with a fetch.
          if (kind === 'pull') setError(null, errorSource('fetch', repo.path))
        }
        if (result.outcome === 'done') {
          const { remote, targetBranch } = options
          const push = {
            remotes: repo.remotes.map((item) => item.name),
            branch,
            destination: remote && targetBranch ? { remote, branch: targetBranch } : undefined
          }
          const text = remoteDoneText({ kind, result, ...push })
          const target = kind === 'push' && !result.upToDate ? pushedTo(push) : null
          const page = target && requestPageFor(target, { remotes: repo.remotes, remoteBranches, accounts: accountsRef.current })
          notify(
            sameRepoPath(getActiveRepo()?.path, repo.path) ? text : `${repo.name}: ${text}`,
            page ? { label: `Create ${page.noun}`, run: () => openLink(page.url) } : undefined
          )
        }
        return result
      } finally {
        if (remoteOpRef.current?.opId === opId) publishRemoteOp(null)
      }
    },
    [getActiveRepo, publishRemoteOp, currentBranchRef, remoteBranchesRef, accountsRef, openLink, setError, notify]
  )

  const cancelRemote = useCallback((): void => {
    const current = remoteOpRef.current
    if (!current || !current.cancellable || current.cancelling) return
    publishRemoteOp({ ...current, cancelling: true })
    void window.gitManager.git.cancelOperation(current.opId)
  }, [publishRemoteOp])

  const pushCurrentBranch = useCallback(async ({ afterFetch = false } = {}): Promise<RemoteOpResult | undefined> => {
    const repo = getActiveRepo()
    if (!repo) throw new Error('No repository is open.')
    if (afterFetch && remoteOpRef.current?.kind === 'fetch') {
      // The commit is made already: show it now, not once the fetch and the push are done.
      await afterGitMutation({ history: 'tip' }).catch(() => undefined)
      while (remoteOpRef.current?.kind === 'fetch') {
        await new Promise<void>((resolve) => idleWaitersRef.current.push(resolve))
      }
      if (!sameRepoPath(getActiveRepo()?.path, repo.path)) {
        throw new Error(`Another repository was opened before the fetch ended. Open ${repo.name} and push from Sync.`)
      }
    }
    if (remoteOpRef.current) throw new Error(remoteOpRunningMessage(remoteOpRef.current))
    // Read from Git, including a commit just created by the commit-and-push form.
    const branch = (await window.gitManager.repo.branches(repo.path)).find((item) => item.current)
    if (!sameRepoPath(getActiveRepo()?.path, repo.path)) return undefined
    if (!branch) throw new Error('Check out a branch before pushing (HEAD is detached).')
    if (!branch.sha) throw new Error('Create a commit before publishing this branch.')
    if (!branch.upstream) {
      // Ensure the dialog can resolve a branch just created outside the app or by the commit form.
      await afterGitMutation({ history: 'tip' })
      if (!sameRepoPath(getActiveRepo()?.path, repo.path)) return undefined
      openBranchDialog({ kind: 'publish', repoPath: repo.path, branchName: branch.name })
      return undefined
    }
    return runRemote('push', {}, branch)
  }, [getActiveRepo, openBranchDialog, runRemote, afterGitMutation])

  /** One remote operation with the busy state and banner; resolves its result, or undefined after an error. */
  const syncOnce = useCallback(
    async (kind: RemoteOpKind, force = false): Promise<RemoteOpResult | undefined> => {
      const repo = getActiveRepo()
      if (!repo) return undefined
      const running = remoteOpRef.current
      if (running) {
        setError(remoteOpRunningMessage(running))
        return undefined
      }
      return runWithBusy(
        async () => {
          try {
            return kind === 'push' && !force ? await pushCurrentBranch() : await runRemote(kind, { force })
          } finally {
            // Also after a failure or cancel: a fetch stopped part way may still have updated some refs.
            // Refreshes whichever repository is active by now, never switching back.
            await afterGitMutation({ history: 'tip' }).catch(() => undefined)
          }
        },
        // `runRemote` ends an earlier error itself: here a cancel, or the publish dialog, is no success.
        { setBusy, setError, source: errorSource(kind, repo.path), succeeded: () => false }
      )
    },
    [getActiveRepo, runRemote, pushCurrentBranch, afterGitMutation, setBusy, setError]
  )

  /** After a diverged pull: merge the upstream in, or rebase onto it. */
  const offerMergeOrRebase = useCallback(
    async (result: RemoteOpResult): Promise<void> => {
      if (!result.upstream) return
      const upstream = result.upstream.replace(/^refs\/(remotes|heads)\//, '')
      const answer = await choose(chooseMergeOrRebase(result.branch ?? 'This branch', upstream))
      if (answer === 'cancel') return
      await runMergeOrRebase(answer === 'confirm' ? 'merge' : 'rebase', result.upstream)
    },
    [choose, runMergeOrRebase]
  )

  // Runs after the busy state of the operation that led here has ended, so the follow-up can take it again.
  const resolveRemoteOutcome = useCallback(
    async (result: RemoteOpResult): Promise<void> => {
      if (result.outcome === 'diverged') {
        await offerMergeOrRebase(result)
        return
      }
      if (result.outcome !== 'rejected') return
      const answer = await choose(choosePullOrForcePush(result.branch ?? 'This branch'))
      if (answer === 'cancel') return
      if (answer === 'alternative') {
        await syncOnce('push', true)
        return
      }
      // Pull, then push what was asked for; a pull that finds the branches diverged asks how to combine them.
      const pulled = await syncOnce('pull')
      if (pulled?.outcome === 'diverged') await offerMergeOrRebase(pulled)
      else if (pulled?.outcome === 'done') await syncOnce('push')
    },
    [choose, syncOnce, offerMergeOrRebase]
  )

  const runSync = useCallback(
    async (kind: RemoteOpKind): Promise<void> => {
      const result = await syncOnce(kind)
      if (result) await resolveRemoteOutcome(result)
    },
    [syncOnce, resolveRemoteOutcome]
  )

  const pushTag = useCallback(
    async (name: string, remove: boolean): Promise<void> => {
      const repo = getActiveRepo()
      if (!repo) return
      const running = remoteOpRef.current
      if (running) {
        setError(remoteOpRunningMessage(running))
        return
      }
      await runWithBusy(
        async () => {
          const opId = crypto.randomUUID()
          publishRemoteOp({ opId, kind: 'push', repoName: repo.name, phase: null, percent: null, cancellable: true, cancelling: false })
          try {
            const result = await window.gitManager.git.pushTag({ repoPath: repo.path, opId, tag: name, remove })
            if (result.outcome === 'done') notify(remove ? `Deleted tag ${name} on the remote` : `Pushed tag ${name}`)
            return result
          } finally {
            if (remoteOpRef.current?.opId === opId) publishRemoteOp(null)
            await afterGitMutation({ history: 'none' }).catch(() => undefined)
          }
        },
        {
          setBusy,
          setError,
          source: errorSource(remove ? 'delete-remote-tag' : 'push-tag', repo.path, name),
          succeeded: (result) => result.outcome === 'done'
        }
      )
    },
    [getActiveRepo, publishRemoteOp, afterGitMutation, setBusy, setError, notify]
  )

  return { remoteOp, runRemote, cancelRemote, pushCurrentBranch, resolveRemoteOutcome, runSync, pushTag }
}
