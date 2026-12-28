import { describe, expect, it } from 'vitest'
import { AppPreferencesSchema } from '../src/shared/ipc'
import { PREFERENCE_SECTIONS, toolOptions } from '../src/renderer/src/logic/preference-rows'

const rows = PREFERENCE_SECTIONS.flatMap((section) => section.rows)

describe('PREFERENCE_SECTIONS', () => {
  it('lists each preference once', () => {
    const keys = rows.map((row) => row.key)
    expect(new Set(keys).size).toBe(keys.length)
  })

  it.each(rows)('$label saves values the schema keeps', (row) => {
    const values = row.kind === 'choice' ? row.options.map((option) => option.value) : row.kind === 'minutes' ? row.options : [true, false]
    expect(values).toContain(AppPreferencesSchema.parse({})[row.key])
    for (const value of values) expect(AppPreferencesSchema.parse({ [row.key]: value })[row.key]).toBe(value)
  })
})

describe('toolOptions', () => {
  const code = { name: 'Visual Studio Code', path: 'C:\\Code.exe' }

  it('adds the saved program when it was not found', () => {
    expect(toolOptions([code], null)).toEqual([code])
    expect(toolOptions([code], code.path)).toEqual([code])
    expect(toolOptions([code], 'D:\\Tools\\My Editor.exe')).toEqual([code, { name: 'My Editor', path: 'D:\\Tools\\My Editor.exe' }])
  })
})
