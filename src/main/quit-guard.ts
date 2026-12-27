/**
 * Holds quitting while Git changes a repository. Reads and transfers are stopped at once; a checkout, merge or
 * commit under way finishes first, since stopping it leaves a half-updated work tree and a stale index.lock.
 */
export interface QuitGuardOptions {
  git: {
    /** Whether something may be writing, known without asking the worker. */
    mayBeWriting: () => boolean
    /** Stops what can be stopped, refuses new changes, and resolves with the methods still writing. */
    close: () => Promise<string[]>
    waitForWrites: () => Promise<void>
    cancelAll: () => void
    reopen: () => void
  }
  /** Tells the user what is being waited for. Resolves true for "Quit now"; closes itself on `signal`. */
  ask: (method: string | null, signal: AbortSignal) => Promise<boolean>
  quit: () => void
  askAfterMs?: number
}

export interface QuitGuard {
  beforeQuit: (event: { preventDefault: () => void }) => void
  /** Resolves when the app may quit; from then on `beforeQuit` lets it. */
  prepare: () => Promise<void>
  /** The app stays open after `prepare`, e.g. because the update could not be installed. */
  abandon: () => void
  /** Show the question again if it was answered with "Wait". */
  remind: () => void
  isQuitting: () => boolean
}

/** Short waits end before the user would have read the question. */
const ASK_AFTER_MS = 1000

export function createQuitGuard({ git, ask, quit, askAfterMs = ASK_AFTER_MS }: QuitGuardOptions): QuitGuard {
  let ready = false
  let holding: Promise<void> | null = null
  let remind = (): void => undefined

  const waitUntilIdle = async (): Promise<void> => {
    const done = new AbortController()
    let method: string | null = null
    let due = false
    let asking = false
    let quitNow = (): void => undefined
    const forced = new Promise<void>((resolve) => {
      quitNow = resolve
    })

    remind = () => {
      if (!due || asking || done.signal.aborted) return
      asking = true
      ask(method, done.signal)
        .then((now) => {
          if (now) quitNow()
        })
        .catch(() => undefined)
        .finally(() => {
          asking = false
        })
    }
    const timer = setTimeout(() => {
      due = true
      remind()
    }, askAfterMs)

    const idle = async (): Promise<void> => {
      try {
        const writing = await git.close()
        if (writing.length === 0) return
        method = writing[0]!
        await git.waitForWrites()
      } catch {
        // The worker is gone, and its Git commands with it: nothing is left to wait for.
      }
    }
    await Promise.race([idle(), forced])
    clearTimeout(timer)
    done.abort()
  }

  const prepare = (): Promise<void> => {
    holding ??= waitUntilIdle().then(() => {
      git.cancelAll()
      ready = true
    })
    return holding
  }

  return {
    prepare,
    beforeQuit(event) {
      if (ready) {
        git.cancelAll()
        return
      }
      if (holding) {
        event.preventDefault()
        remind()
        return
      }
      // Decided here and now: a held quit also interrupts logging out of macOS.
      if (!git.mayBeWriting()) {
        void git.close().catch(() => undefined)
        git.cancelAll()
        return
      }
      event.preventDefault()
      void prepare().then(quit)
    },
    abandon() {
      if (!ready) return
      ready = false
      holding = null
      git.reopen()
    },
    remind: () => remind(),
    isQuitting: () => holding !== null
  }
}
