import type React from 'react'
import { Copy, X } from 'lucide-react'
import { Banner, ErrorText } from '../components/ui'
import { SHOWN_ERRORS } from '../logic/error-queue'
import { useAppStatus, useAppStatusActions } from '../state/AppStatusProvider'

/** Closing an error removes its button: keyboard users go on with the next error's, when there is one. */
function focusNeighbour(button: HTMLElement): void {
  const item = button.closest('.error-item')
  const other = item?.nextElementSibling ?? item?.previousElementSibling
  other?.querySelector<HTMLElement>('.error-dismiss')?.focus()
}

/** The app-level errors, newest first. logic/error-queue says when one goes away by itself. */
export function ErrorQueue(): React.JSX.Element | null {
  const { errors } = useAppStatus()
  const { dismissError, dismissAllErrors, copyText } = useAppStatusActions()
  if (errors.length === 0) return null
  const more = errors.length - SHOWN_ERRORS

  return (
    <div className="error-queue" role="group" aria-label="Errors">
      {errors.slice(0, SHOWN_ERRORS).map(({ id, message, count, repoName }) => (
        <Banner key={id} className="error-item">
          <div className="error-main">
            {repoName && <div className="error-origin">In {repoName}</div>}
            <ErrorText message={message}>
              {count > 1 && <span className="error-count" title={`Happened ${count} times`}> ×{count}</span>}
            </ErrorText>
          </div>
          {/* `title` only: the styled hint would be cut off by the scrolling list. */}
          <button type="button" className="icon-btn error-copy" aria-label="Copy error" title="Copy error" onClick={() => copyText(message, 'Error copied')}>
            <Copy size={14} strokeWidth={1.75} />
          </button>
          <button
            type="button"
            className="icon-btn error-dismiss"
            aria-label="Dismiss error"
            title="Dismiss"
            onClick={(e) => {
              focusNeighbour(e.currentTarget)
              dismissError(id)
            }}
          >
            <X size={14} strokeWidth={2} />
          </button>
        </Banner>
      ))}
      {more > 0 && (
        <div className="error-more">
          <span className="muted">and {more} more</span>
          <button type="button" className="ghost-btn" onClick={dismissAllErrors}>
            Dismiss all
          </button>
        </div>
      )}
    </div>
  )
}
