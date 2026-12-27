import { describe, expect, it } from 'vitest'
import {
  buildFileTree,
  fileRowIndex,
  firstListedFile,
  folderCheckState,
  folderRowIndex,
  isFolderOpen,
  NONE_CLOSED,
  setFolderOpen,
  treeStep,
  visibleItems,
  type ClosedFolders,
  type FileTree,
  type FileTreeFolder,
  type FileTreeItem
} from '../src/renderer/src/logic/file-tree'

interface File {
  path: string
}
const filesAt = (...paths: string[]): File[] => paths.map((path) => ({ path }))
const treeOf = (...paths: string[]): FileTree<File> => buildFileTree(filesAt(...paths))

/** One line per row, indented by depth: `src/app (2)` for a folder, the name for a file. */
const drawn = (rows: readonly FileTreeItem<File>[]): string[] =>
  rows.map((row) => '  '.repeat(row.depth) + (row.kind === 'folder' ? `${row.label} (${row.end - row.start})` : row.label))
const folderAt = (tree: FileTree<File>, path: string): FileTreeFolder => {
  const item = tree.items[folderRowIndex(tree.items, path)]
  if (item?.kind !== 'folder') throw new Error(`no folder ${path}`)
  return item
}

describe('buildFileTree', () => {
  it('lists folders before files, both by name, with numbers in order', () => {
    expect(drawn(treeOf('b.ts', 'a10.ts', 'a2.ts', 'Z.md', 'src/x.ts', 'docs/y.md', 'docs/api/z.md').items)).toEqual([
      'docs (2)',
      '  api (1)',
      '    z.md',
      '  y.md',
      'src (1)',
      '  x.ts',
      'a2.ts',
      'a10.ts',
      'b.ts',
      'Z.md'
    ])
  })

  it('shows a chain of folders with nothing else in them as one row', () => {
    const tree = treeOf('src/renderer/src/a.ts', 'src/renderer/src/lib/deep/er/b.ts')
    expect(drawn(tree.items)).toEqual(['src/renderer/src (2)', '  lib/deep/er (1)', '    b.ts', '  a.ts'])
    expect(folderAt(tree, 'src/renderer')).toMatchObject({
      path: 'src/renderer/src',
      chain: ['src', 'src/renderer', 'src/renderer/src']
    })
    expect(folderAt(tree, 'src/renderer/src/lib/deep/er').path).toBe('src/renderer/src/lib/deep/er')
    expect(tree.maxDepth).toBe(2)
  })

  it('puts a renamed file where it is now', () => {
    const moved = { path: 'lib/new.ts', oldPath: 'src/old.ts' }
    const tree = buildFileTree([moved, { path: 'src/kept.ts' }])
    expect(drawn(tree.items)).toEqual(['lib (1)', '  new.ts', 'src (1)', '  kept.ts'])
    expect(tree.files[0]).toBe(moved)
  })

  it('keeps a file apart from a folder of that name or with the same start', () => {
    // A deleted file whose place a folder took, and a new folder Git lists as one entry.
    expect(drawn(treeOf('src', 'src/a.ts', 'src-old/b.ts', 'srcs.ts', 'new/').items)).toEqual([
      'src (1)',
      '  a.ts',
      'src-old (1)',
      '  b.ts',
      'new/',
      'src',
      'srcs.ts'
    ])
  })

  it('keeps folders and files that differ only in case apart, in a fixed order', () => {
    const paths = ['Src/a.ts', 'src/b.ts', 'README', 'readme']
    const rows = drawn(treeOf(...paths).items)
    expect(rows).toHaveLength(6)
    expect(rows).toEqual(drawn(treeOf(...paths.reverse()).items))
  })

  it('tells files apart by their key', () => {
    const tree = buildFileTree(filesAt('a.ts', 'a.ts'), (() => { let n = 0; return () => `k${n++}` })())
    expect(tree.keys).toEqual(['k0', 'k1'])
  })

  it('counts the place of each item among its siblings', () => {
    expect(treeOf('d/a', 'd/b', 'c').items.map(({ position, siblings }) => [position, siblings])).toEqual([
      [1, 2],
      [1, 2],
      [2, 2],
      [2, 2]
    ])
  })

  it('is empty without files', () => {
    expect(treeOf()).toEqual({ files: [], keys: [], items: [], maxDepth: 0 })
  })

  it('builds the same tree from some of its files in tree order', () => {
    const all = treeOf('b/x.ts', 'a/10.ts', 'a/9.ts', 'a/c/d/e.ts', 'top.ts')
    const some = all.files.filter((file) => file.path !== 'a/c/d/e.ts')
    expect(buildFileTree(some, undefined, true)).toEqual(buildFileTree([...some].reverse()))
  })

  it('handles 7,500 files in 600 folders quickly', () => {
    const files = Array.from({ length: 7500 }, (_, i) => {
      const dir = i % 600
      return { path: `src/mod${dir % 20}/part${dir % 7}/dir${dir}/file${i}.ts` }
    })
    const start = performance.now()
    const tree = buildFileTree(files)
    // About 10 ms; the limit only catches work that grows with the square of the files.
    expect(performance.now() - start).toBeLessThan(500)
    expect(tree.files).toHaveLength(7500)
    expect(folderAt(tree, 'src')).toMatchObject({ start: 0, end: 7500, itemsEnd: tree.items.length })
  })
})

describe('firstListedFile', () => {
  it('is the file at the top of the list or of the tree', () => {
    const lists = [
      ['.editorconfig', 'README.md', 'src/b.ts', 'src/a/z.ts'],
      ['a/b.ts', 'a/b/c.ts'],
      ['b2/x', 'b10/x', 'B1/x'],
      ['only.ts']
    ]
    for (const paths of lists) {
      const files = filesAt(...paths)
      expect(firstListedFile(files, false)).toBe(files[0])
      expect(firstListedFile(files, true)).toBe(buildFileTree(files).files[0])
    }
    expect(firstListedFile([], true)).toBeUndefined()
  })
})

describe('closed folders', () => {
  const tree = treeOf('a/one.ts', 'a/b/two.ts', 'c.ts')

  it('hide what is below them and leave the rest', () => {
    const closed = setFolderOpen(NONE_CLOSED, folderAt(tree, 'a'), false)
    expect(drawn(visibleItems(tree, closed))).toEqual(['a (2)', 'c.ts'])
    expect(drawn(visibleItems(tree, setFolderOpen(NONE_CLOSED, folderAt(tree, 'a/b'), false)))).toEqual([
      'a (2)',
      '  b (1)',
      '  one.ts',
      'c.ts'
    ])
    expect(visibleItems(tree, setFolderOpen(closed, folderAt(tree, 'a'), true))).toBe(tree.items)
  })

  it('stay closed when a chain gets longer or is split', () => {
    const closed = setFolderOpen(NONE_CLOSED, folderAt(tree, 'a'), false)
    const longer = treeOf('a/b/two.ts')
    expect(isFolderOpen(folderAt(longer, 'a'), closed)).toBe(false)
    // Opening the longer chain opens all of it.
    expect(setFolderOpen(closed, folderAt(longer, 'a'), true).size).toBe(0)

    const deep = setFolderOpen(NONE_CLOSED, folderAt(longer, 'a/b'), false)
    expect(drawn(visibleItems(tree, deep))).toEqual(['a (2)', '  b (1)', '  one.ts', 'c.ts'])
  })

  it('stand in for a file they hide', () => {
    const closed = new Set(['a'])
    const rows = visibleItems(tree, closed)
    expect(fileRowIndex(tree, rows, 'a/b/two.ts')).toBe(0)
    expect(fileRowIndex(tree, rows, 'c.ts')).toBe(1)
    expect(fileRowIndex(tree, rows, 'gone.ts')).toBe(-1)
    expect(fileRowIndex(tree, rows, null)).toBe(-1)
    // Of two closed folders, the outer one is what shows.
    expect(fileRowIndex(tree, visibleItems(tree, new Set(['a', 'a/b'])), 'a/b/two.ts')).toBe(0)
    expect(fileRowIndex(tree, visibleItems(tree, new Set(['a/b'])), 'a/b/two.ts')).toBe(1)
  })
})

describe('treeStep', () => {
  // a, a/b, a/b/two.ts, a/one.ts, c.ts
  const tree = treeOf('a/one.ts', 'a/b/two.ts', 'c.ts')
  const step = (key: string, index: number, closed: ClosedFolders = NONE_CLOSED, fixed = false) =>
    treeStep(key, visibleItems(tree, closed), index, closed, fixed)

  it('opens and closes folders', () => {
    expect(step('ArrowLeft', 0)).toMatchObject({ kind: 'toggle', folder: { path: 'a' }, open: false })
    expect(step('ArrowRight', 0, new Set(['a']))).toMatchObject({ kind: 'toggle', folder: { path: 'a' }, open: true })
  })

  it('goes to the first child and to the parent', () => {
    expect(step('ArrowRight', 0)).toEqual({ kind: 'move', index: 1 })
    expect(step('ArrowLeft', 3)).toEqual({ kind: 'move', index: 0 })
    expect(step('ArrowLeft', 2)).toEqual({ kind: 'move', index: 1 })
    expect(step('ArrowLeft', 1, new Set(['a/b']))).toEqual({ kind: 'move', index: 0 })
  })

  it('stays where there is nowhere to go', () => {
    expect(step('ArrowRight', 4)).toBeNull()
    expect(step('ArrowLeft', 4)).toBeNull()
    expect(step('ArrowLeft', 0, new Set(['a']))).toBeNull()
    expect(step('ArrowLeft', -1)).toBeNull()
    expect(step('ArrowDown', 0)).toBeNull()
  })

  it('only moves while a filter keeps the folders open', () => {
    expect(step('ArrowLeft', 0, NONE_CLOSED, true)).toBeNull()
    expect(step('ArrowLeft', 1, NONE_CLOSED, true)).toEqual({ kind: 'move', index: 0 })
  })
})

describe('folderCheckState', () => {
  it('sums up the files below a folder, hidden ones too', () => {
    const tree = treeOf('a/one.ts', 'a/b/two.ts', 'c.ts')
    const states = (...checked: string[]): string[] => {
      const stateOf = folderCheckState(tree, new Set(checked))
      return [stateOf(folderAt(tree, 'a')), stateOf(folderAt(tree, 'a/b'))]
    }
    expect(states()).toEqual(['none', 'none'])
    expect(states('c.ts')).toEqual(['none', 'none'])
    expect(states('a/b/two.ts')).toEqual(['some', 'all'])
    expect(states('a/b/two.ts', 'a/one.ts')).toEqual(['all', 'all'])
  })
})
