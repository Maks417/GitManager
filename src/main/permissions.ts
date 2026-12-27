import type { Session } from 'electron'
import { isTrustedAppUrl } from './app-url'

/**
 * `navigator.clipboard.writeText`, behind every Copy command, and `readText`, which Paste in the merge editor's
 * context menu falls back to (Ctrl+V needs no permission). The app uses no other web permission.
 */
const ALLOWED = new Set(['clipboard-sanitized-write', 'clipboard-read'])

/** Whether a page may have a web permission: only those the app needs, and only in its own top-level document. */
export function isPermissionAllowed(
  permission: string,
  frame: { requestingUrl?: string; isMainFrame: boolean },
  isAppUrl: (url: string) => boolean
): boolean {
  return ALLOWED.has(permission) && frame.isMainFrame && !!frame.requestingUrl && isAppUrl(frame.requestingUrl)
}

/** Refuses camera, microphone, location, notifications, devices and the rest, which Electron grants by default. */
export function restrictPermissions(session: Session): void {
  // Chromium goes straight to the request for a clipboard write, so both handlers need the allow-list.
  session.setPermissionRequestHandler((_contents, permission, callback, details) => {
    callback(isPermissionAllowed(permission, details, isTrustedAppUrl))
  })
  session.setPermissionCheckHandler((_contents, permission, _origin, details) =>
    isPermissionAllowed(permission, details, isTrustedAppUrl)
  )
  session.setDevicePermissionHandler(() => false)
  // Screen capture is refused as `media` above. No handler refuses it too, while one that offers no stream throws.
  session.setDisplayMediaRequestHandler(null)
}
