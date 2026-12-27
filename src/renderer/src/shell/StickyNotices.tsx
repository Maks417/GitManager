import type React from 'react'
import { X } from 'lucide-react'
import { Banner, IconButton } from '../components/ui'
import { useAppStatus, useAppStatusActions } from '../state/AppStatusProvider'

/** Warnings about the whole app (e.g. a Git that is too old). Each stays until it is closed. */
export function StickyNotices(): React.JSX.Element {
  const { notices } = useAppStatus()
  const { dismissNotice } = useAppStatusActions()
  return (
    <>
      {notices.map(({ id, message }) => (
        <Banner key={id} tone="warning" className="watch-notice">
          <span className="watch-notice-text">{message}</span>
          <IconButton label="Dismiss warning" hint="Dismiss" onClick={() => dismissNotice(id)}>
            <X size={14} strokeWidth={2} />
          </IconButton>
        </Banner>
      ))}
    </>
  )
}
