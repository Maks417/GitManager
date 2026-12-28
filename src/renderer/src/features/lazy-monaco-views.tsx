import { useEffect, useState } from 'react'
import type React from 'react'
import { ReloadNeededError } from '../logic/reload-needed'

type MonacoViews = typeof import('./monaco-views')

let loaded: MonacoViews | null = null
let loading: Promise<MonacoViews> | null = null

/**
 * Loads Monaco and the views below, once. No retry: Chromium remembers a failed module until the page reloads.
 * Asking for the file under another address (`?retry`) would load it, but not for the languages' own files, which
 * import this one by its plain name.
 */
export function loadMonacoViews(): Promise<MonacoViews> {
  loading ??= import('./monaco-views').then((views) => (loaded = views))
  return loading
}

/**
 * The views, or null while they load; a failed load is thrown for the error boundary around the view, which
 * offers to reload the window. Used instead
 * of React.lazy, which shows its fallback for a moment even when the module is already there, and then keeps it up
 * to 300 ms longer.
 */
function useMonacoViews(): MonacoViews | null {
  const [views, setViews] = useState(loaded)
  const [failure, setFailure] = useState<{ error: unknown } | null>(null)
  useEffect(() => {
    if (views) return
    let cancelled = false
    loadMonacoViews().then(
      (result) => {
        if (!cancelled) setViews(result)
      },
      (error: unknown) => {
        if (!cancelled) setFailure({ error })
      }
    )
    return () => {
      cancelled = true
    }
  }, [views])
  if (failure) throw new ReloadNeededError('The editor could not be loaded. Reload the window to try again.', failure.error)
  return views
}

/** The same line the panes show while the diff itself loads, so that waiting for Monaco looks no different. */
export function FileDiffViewer(props: React.ComponentProps<MonacoViews['FileDiffViewer']>): React.JSX.Element {
  const views = useMonacoViews()
  return views ? <views.FileDiffViewer {...props} /> : <div className="empty-state muted">Loading diff…</div>
}

export function BlameModal(props: React.ComponentProps<MonacoViews['BlameModal']>): React.JSX.Element | null {
  const views = useMonacoViews()
  return views && <views.BlameModal {...props} />
}

export function MergeEditorModal(): React.JSX.Element | null {
  const views = useMonacoViews()
  return views && <views.MergeEditorModal />
}
