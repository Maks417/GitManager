import { useEffect, useState } from 'react'
import type React from 'react'
import { Check } from 'lucide-react'
import { useSuccess } from '../state/AppStatusProvider'

const SHOWN_MS = 4000

/** "Pushed main to origin", "Copied": shown for a moment in the corner. Clicks go through it to what is below. */
export function SuccessLine(): React.JSX.Element {
  const success = useSuccess()
  const [expiredId, setExpiredId] = useState<number | null>(null)
  const id = success?.id ?? null

  useEffect(() => {
    if (id === null) return
    const timer = setTimeout(() => setExpiredId(id), SHOWN_MS)
    return () => clearTimeout(timer)
  }, [id])

  return (
    // Always on the page, so that screen readers announce what appears in it.
    <div className="success-line" role="status">
      {success && success.id !== expiredId && (
        <div key={success.id} className="success-text">
          <Check size={14} strokeWidth={2} aria-hidden />
          <span>{success.text}</span>
        </div>
      )}
    </div>
  )
}
