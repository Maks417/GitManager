import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { colorDeletedLines } from '../../src/renderer/src/features/diff/deleted-line-colors'

type Args = Parameters<typeof colorDeletedLines>

function fakes(changes: unknown[] | null): { args: Args; tokens: () => void; redraws: () => number; zones: Set<string> } {
  const listeners = new Set<() => void>()
  const zones = new Set<string>()
  let redraws = 0
  const accessor = {
    addZone: () => {
      zones.add('zone')
      return 'zone'
    },
    removeZone: (id: string) => void zones.delete(id)
  }
  const editor = {
    getLineChanges: () => changes,
    getModifiedEditor: () => ({
      changeViewZones: (change: (a: typeof accessor) => void) => {
        redraws++
        change(accessor)
      }
    })
  }
  const model = {
    onDidChangeTokens: (listener: () => void) => {
      listeners.add(listener)
      return { dispose: () => void listeners.delete(listener) }
    }
  }
  return {
    args: [editor, model] as unknown as Args,
    tokens: () => listeners.forEach((listener) => listener()),
    redraws: () => redraws,
    zones
  }
}

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

it('draws the deleted lines again once, after the last tokens', () => {
  const { args, tokens, redraws, zones } = fakes([{}])
  colorDeletedLines(...args)
  tokens()
  tokens()
  expect(redraws()).toBe(0)
  vi.runAllTimers()
  expect(redraws()).toBe(1)
  expect(zones.size).toBe(0)
})

it('leaves the editor alone before its diff has arrived and after it is closed', () => {
  const early = fakes(null)
  colorDeletedLines(...early.args)
  early.tokens()
  vi.runAllTimers()
  expect(early.redraws()).toBe(0)

  const closed = fakes([{}])
  const stop = colorDeletedLines(...closed.args)
  closed.tokens()
  stop()
  closed.tokens()
  vi.runAllTimers()
  expect(closed.redraws()).toBe(0)
})
