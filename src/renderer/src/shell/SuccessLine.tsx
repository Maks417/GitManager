import { useEffect, useRef, useState } from 'react'
import type React from 'react'
import { Check, X } from 'lucide-react'
import { useAppStatusActions, useSuccess } from '../state/AppStatusProvider'

const SHOWN_MS = 4000

/**
 * "Pushed main to origin", "Copied": shown for a moment in the corner. Clicks go through it to what is below. One with
 * an action ("Create pull request") takes clicks and stays until it is used, dismissed or followed by another action.
 */
export function SuccessLine(): React.JSX.Element {
  const success = useSuccess()
  const { dismissSuccess } = useAppStatusActions()
  const [expiredId, setExpiredId] = useState<number | null>(null)
  /** Where focus was before it came here. */
  const cameFrom = useRef<HTMLElement | null>(null)
  const id = success?.id ?? null
  const action = success?.action
  const stays = Boolean(action)

  useEffect(() => {
    if (id === null || stays) return
    const timer = setTimeout(() => setExpiredId(id), SHOWN_MS)
    return () => clearTimeout(timer)
  }, [id, stays])

  /** The focused button goes away with the line. */
  const close = (): void => {
    dismissSuccess()
    if (cameFrom.current?.isConnected) cameFrom.current.focus()
  }

  return (
    // Always on the page, so that screen readers announce what appears in it.
    <div className="success-line" role="status">
      {success && success.id !== expiredId && (
        <div
          key={success.id}
          className={`success-text${action ? ' with-action' : ''}`}
          onFocus={(e) => {
            if (e.relatedTarget instanceof HTMLElement && !e.currentTarget.contains(e.relatedTarget)) cameFrom.current = e.relatedTarget
          }}
        >
          <Check size={14} strokeWidth={2} aria-hidden />
          <span>{success.text}</span>
          {action && (
            <>
              <button
                type="button"
                className="success-action"
                onClick={() => {
                  close()
                  action.run()
                }}
              >
                {action.label}
              </button>
              <button type="button" className="icon-btn" aria-label="Dismiss" title="Dismiss" onClick={close}>
                <X size={14} strokeWidth={2} />
              </button>
            </>
          )}
        </div>
      )}
    </div>
  )
}
