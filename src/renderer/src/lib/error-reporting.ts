import type { RendererErrorReport } from '@shared/ipc'
import { isHarmlessError } from '../logic/error-details'
import { toErrorMessage } from './errors'

/** Write an error to the app's log file. Never throws: it runs while something else is already failing. */
export function reportError(
  kind: RendererErrorReport['kind'],
  error: unknown,
  extra: { area?: string; componentStack?: string | null } = {}
): void {
  try {
    const message = toErrorMessage(error)
    if (isHarmlessError(error, message)) return
    window.gitManager.app.reportError({
      kind,
      message,
      ...(extra.area ? { area: extra.area } : {}),
      ...(error instanceof Error && error.stack ? { stack: error.stack } : {}),
      ...(extra.componentStack ? { componentStack: extra.componentStack } : {})
    })
  } catch {
    // The preload bridge is missing, so there is nowhere to report to.
  }
}

window.addEventListener('error', (e) => reportError('window', e.error ?? e.message))
window.addEventListener('unhandledrejection', (e) => reportError('promise', e.reason))
