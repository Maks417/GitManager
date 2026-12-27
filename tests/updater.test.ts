import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const fakeUpdater = vi.hoisted(() => {
  // A stand-in for electron-updater's AppUpdater that finds no newer release.
  const listeners = new Map<string, Array<(arg?: unknown) => void>>()
  const emit = (event: string, arg?: unknown): void => listeners.get(event)?.forEach((fn) => fn(arg))
  return {
    emit,
    autoDownload: false,
    autoInstallOnAppQuit: false,
    on(event: string, fn: (arg?: unknown) => void) {
      listeners.set(event, [...(listeners.get(event) ?? []), fn])
      return this
    },
    removeAllListeners() {
      listeners.clear()
      return this
    },
    checkForUpdates: vi.fn(async () => {
      emit('checking-for-update')
      emit('update-not-available', { version: '1.0.0' })
      return null
    }),
    quitAndInstall: vi.fn()
  }
})

vi.mock('electron', () => ({ app: { isPackaged: true, getVersion: () => '1.0.0' } }))
// What import() of electron-updater gives the packaged app: CommonJS, with `autoUpdater` defined as a
// getter that Node does not detect as a named export, so it is only reachable through `default`.
vi.mock('electron-updater', () => ({ default: { autoUpdater: fakeUpdater } }))

const realPlatform = process.platform
function setPlatform(platform: string): void {
  Object.defineProperty(process, 'platform', { value: platform })
}

/** electron-updater finds version 2.0.0. */
function offerUpdate(): void {
  fakeUpdater.checkForUpdates.mockImplementationOnce(async () => {
    fakeUpdater.emit('update-available', { version: '2.0.0', releaseNotes: 'New things' })
    return null
  })
}

beforeEach(() => {
  vi.resetModules()
  vi.clearAllMocks()
  setPlatform('win32')
})

afterEach(() => {
  setPlatform(realPlatform)
  vi.unstubAllGlobals()
})

describe('updater in a packaged app', () => {
  it('checks for updates when electron-updater only exposes autoUpdater on its default export', async () => {
    const { checkForUpdates } = await import('../src/main/updater')
    const status = await checkForUpdates()
    expect(status).toMatchObject({ checking: false, available: false, error: null, version: '1.0.0' })
    expect(fakeUpdater.autoDownload).toBe(true)
    expect(fakeUpdater.checkForUpdates).toHaveBeenCalledOnce()
  })

  it('installs a downloaded update through the same updater, once Git is done', async () => {
    const { installUpdate } = await import('../src/main/updater')
    let gitDone = (): void => undefined
    const prepare = vi.fn(() => new Promise<void>((resolve) => (gitDone = resolve)))
    installUpdate({ prepare, abandon: vi.fn() })
    await vi.waitFor(() => expect(prepare).toHaveBeenCalledOnce())
    expect(fakeUpdater.quitAndInstall).not.toHaveBeenCalled()
    gitDone()
    await vi.waitFor(() => expect(fakeUpdater.quitAndInstall).toHaveBeenCalledOnce())
  })

  it('keeps the app usable when the installer cannot start', async () => {
    const { checkForUpdates, getUpdateStatus, installUpdate } = await import('../src/main/updater')
    await checkForUpdates()
    fakeUpdater.quitAndInstall.mockImplementationOnce(() => fakeUpdater.emit('error', new Error('No installer')))
    const abandon = vi.fn()
    installUpdate({ prepare: async () => undefined, abandon })
    await vi.waitFor(() => expect(abandon).toHaveBeenCalledOnce())
    expect(getUpdateStatus().error).toBe('No installer')
  })

  it('downloads updates on Windows', async () => {
    const { checkForUpdates } = await import('../src/main/updater')
    offerUpdate()
    expect(await checkForUpdates()).toMatchObject({ available: true, version: '2.0.0', releaseUrl: null })
    expect(fakeUpdater.autoDownload).toBe(true)
    expect(fakeUpdater.autoInstallOnAppQuit).toBe(true)
  })

  it('only reports updates on a macOS build without a Developer ID', async () => {
    setPlatform('darwin')
    const { checkForUpdates, installUpdate } = await import('../src/main/updater')
    offerUpdate()
    expect(await checkForUpdates()).toMatchObject({
      available: true,
      downloaded: false,
      version: '2.0.0',
      error: null,
      releaseUrl: 'https://github.com/Maks417/GitManager/releases/latest'
    })
    expect(fakeUpdater.autoDownload).toBe(false)
    expect(fakeUpdater.autoInstallOnAppQuit).toBe(false)

    const prepare = vi.fn(async () => undefined)
    installUpdate({ prepare, abandon: vi.fn() })
    expect(prepare).not.toHaveBeenCalled()
  })

  it('downloads updates on a signed macOS build', async () => {
    setPlatform('darwin')
    vi.stubGlobal('__MAC_SIGNED__', true)
    const { checkForUpdates } = await import('../src/main/updater')
    offerUpdate()
    expect(await checkForUpdates()).toMatchObject({ available: true, version: '2.0.0', releaseUrl: null })
    expect(fakeUpdater.autoDownload).toBe(true)
    expect(fakeUpdater.autoInstallOnAppQuit).toBe(true)
  })
})
