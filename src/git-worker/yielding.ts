import type { RemoteProgress } from '@shared/ipc'

/** Longest wait for a fetch that has everything and only has to update its refs. */
const FINISH_MS = 2000
/** Git's last steps before it updates the refs. */
const LAST_STEPS_RE = /^(Receiving objects|Unpacking objects|Resolving deltas)$/

/**
 * How a background transfer gives way to the user's action: it is stopped at once, except when the download is
 * complete. Git is then writing refs, which takes a moment; stopped there on Windows it could leave a ref's lock
 * file behind, and later fetches would fail on it. So it gets up to `finishMs` to end by itself.
 */
export function createYield(
  controller: AbortController,
  finishMs = FINISH_MS
): { watch: (forward: (progress: RemoteProgress) => void) => (progress: RemoteProgress) => void; onYield: () => void } {
  let downloaded = false
  let yielded = false
  return {
    watch: (forward) => (progress) => {
      downloaded = progress.percent === 100 && LAST_STEPS_RE.test(progress.phase)
      forward(progress)
      // A second remote began, or more is to come after all.
      if (yielded && !downloaded) controller.abort()
    },
    onYield: () => {
      yielded = true
      if (downloaded) setTimeout(() => controller.abort(), finishMs).unref()
      else controller.abort()
    }
  }
}
