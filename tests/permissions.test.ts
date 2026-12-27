import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ app: { isPackaged: true } }))

import type { Session } from 'electron'
import { getAppUrl } from '../src/main/app-url'
import { isPermissionAllowed, restrictPermissions } from '../src/main/permissions'

const APP = 'file:///C:/app/index.html'
const isApp = (url: string): boolean => url === APP

describe('isPermissionAllowed', () => {
  it('lets the app copy text', () => {
    expect(isPermissionAllowed('clipboard-sanitized-write', { requestingUrl: APP, isMainFrame: true }, isApp)).toBe(true)
  })

  it('lets the app read the clipboard, for Paste in an editor menu', () => {
    expect(isPermissionAllowed('clipboard-read', { requestingUrl: APP, isMainFrame: true }, isApp)).toBe(true)
    expect(isPermissionAllowed('clipboard-read', { requestingUrl: 'file:///C:/repo/index.html', isMainFrame: true }, isApp)).toBe(false)
  })

  it('refuses copying to other pages, frames inside the app and requests without a page', () => {
    const copy = (requestingUrl: string | undefined, isMainFrame: boolean): boolean =>
      isPermissionAllowed('clipboard-sanitized-write', { requestingUrl, isMainFrame }, isApp)
    expect(copy('file:///C:/repo/index.html', true)).toBe(false)
    expect(copy(APP, false)).toBe(false)
    expect(copy(undefined, true)).toBe(false)
    expect(copy('', true)).toBe(false)
  })

  it.each(['media', 'geolocation', 'notifications', 'display-capture', 'fullscreen', 'usb', 'openExternal', 'unknown'])(
    'refuses %s even to the app',
    (permission) => {
      expect(isPermissionAllowed(permission, { requestingUrl: APP, isMainFrame: true }, isApp)).toBe(false)
    }
  )
})

it('applies the allow-list to both requests and checks, and refuses devices', () => {
  const handlers = {
    setPermissionRequestHandler: vi.fn(),
    setPermissionCheckHandler: vi.fn(),
    setDevicePermissionHandler: vi.fn(),
    setDisplayMediaRequestHandler: vi.fn()
  }
  restrictPermissions(handlers as unknown as Session)
  const details = { requestingUrl: getAppUrl(), isMainFrame: true }
  const request = (permission: string): boolean => {
    const callback = vi.fn()
    handlers.setPermissionRequestHandler.mock.calls[0]![0](null, permission, callback, details)
    return callback.mock.calls[0]![0]
  }
  const check = (permission: string): boolean =>
    handlers.setPermissionCheckHandler.mock.calls[0]![0](null, permission, 'file:///', details)
  expect([request('clipboard-sanitized-write'), check('clipboard-sanitized-write')]).toEqual([true, true])
  expect([request('media'), check('media')]).toEqual([false, false])
  expect(handlers.setDevicePermissionHandler.mock.calls[0]![0]({})).toBe(false)
})
