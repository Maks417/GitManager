import { describe, expect, it } from 'vitest'
import { pathFilter } from '../src/renderer/src/logic/path-filter'

const PATHS = ['src/main/app.ts', 'src/main/menu.ts', 'docs/App.md', 'vendor/']
const keep = (query: string): string[] => PATHS.filter(pathFilter(query) ?? (() => true))

describe('pathFilter', () => {
  it('does not filter on blank text', () => {
    expect(pathFilter('')).toBeNull()
    expect(pathFilter('  ')).toBeNull()
  })

  it('needs every word, in any order and case', () => {
    expect(keep('app')).toEqual(['src/main/app.ts', 'docs/App.md'])
    expect(keep('MENU src')).toEqual(['src/main/menu.ts'])
    expect(keep('menu docs')).toEqual([])
  })

  it('matches wildcards against the path or the file name', () => {
    expect(keep('*.ts')).toEqual(['src/main/app.ts', 'src/main/menu.ts'])
    expect(keep('app.*')).toEqual(['src/main/app.ts', 'docs/App.md'])
    expect(keep('docs/*')).toEqual(['docs/App.md'])
  })

  it('treats other characters literally and accepts backslashes', () => {
    expect(keep('app(.ts')).toEqual([])
    expect(keep('src\\main\\app')).toEqual(['src/main/app.ts'])
  })
})
