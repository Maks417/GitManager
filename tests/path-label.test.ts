import { describe, expect, it } from 'vitest'
import { pathDetail, pathTitle, renameDetail, splitPath } from '../src/renderer/src/logic/path-label'

describe('splitPath', () => {
  it('separates the name from its folder', () => {
    expect(splitPath('src/app/main.ts')).toEqual({ name: 'main.ts', folder: 'src/app' })
    expect(splitPath('README.md')).toEqual({ name: 'README.md', folder: '' })
  })

  it('keeps the slash of a folder entry in its name', () => {
    expect(splitPath('vendor/lib/')).toEqual({ name: 'lib/', folder: 'vendor' })
    expect(splitPath('vendor/')).toEqual({ name: 'vendor/', folder: '' })
  })
})

describe('pathDetail', () => {
  it('is the folder of a file that kept its path', () => {
    expect(pathDetail('src/a.ts')).toBe('src')
    expect(pathDetail('a.ts')).toBe('')
  })

  it('names where a renamed file came from', () => {
    expect(pathDetail('src/new.ts', 'src/old.ts')).toBe('src ← old.ts')
    expect(pathDetail('lib/a.ts', 'src/a.ts')).toBe('lib ← src/a.ts')
    expect(pathDetail('new.ts', 'old.ts')).toBe('← old.ts')
  })
})

describe('renameDetail', () => {
  it('names only where a file came from', () => {
    expect(renameDetail('src/a.ts')).toBe('')
    expect(renameDetail('src/new.ts', 'src/old.ts')).toBe('← old.ts')
    expect(renameDetail('lib/a.ts', 'src/a.ts')).toBe('← src/a.ts')
  })
})

describe('pathTitle', () => {
  it('has the full path, and both of a rename', () => {
    expect(pathTitle('src/a.ts')).toBe('src/a.ts')
    expect(pathTitle('src/b.ts', 'src/a.ts')).toBe('src/a.ts → src/b.ts')
  })
})
