import { cleanup } from '@testing-library/react'
import { afterEach, beforeEach, vi } from 'vitest'

// Monaco needs a real layout engine and takes seconds to load. The smoke suite covers it in the built app.
vi.mock('@renderer/src/features/diff/FileDiffViewer', () => ({ FileDiffViewer: () => null }))
vi.mock('@renderer/src/features/blame/BlameModal', () => ({ BlameModal: () => null }))

beforeEach(() => {
  // Debounces and the error queue's clock move only when a test says so (see `settle`).
  vi.useFakeTimers()
})

afterEach(() => {
  cleanup()
  vi.clearAllTimers()
  vi.useRealTimers()
})
