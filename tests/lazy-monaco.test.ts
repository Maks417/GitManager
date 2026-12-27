import { existsSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { expect, it } from 'vitest'

const SOURCE = resolve('src/renderer/src')

/** The renderer's own modules a file imports when it loads; type-only and dynamic imports load nothing then. */
function staticImports(file: string): string[] {
  const from = /^(?:import|export)\s(?!type\s)(?:[^'"]*?\sfrom\s+)?['"](\.[^'"]+)['"]/gm
  return [...readFileSync(file, 'utf8').matchAll(from)].flatMap(([, path]) => {
    const base = resolve(dirname(file), path!)
    return [`${base}.ts`, `${base}.tsx`, resolve(base, 'index.ts')].filter((candidate) => existsSync(candidate))
  })
}

function reachableFrom(entry: string): Set<string> {
  const seen = new Set<string>()
  const queue = [entry]
  for (let file = queue.pop(); file; file = queue.pop()) {
    if (seen.has(file)) continue
    seen.add(file)
    queue.push(...staticImports(file))
  }
  return seen
}

it('keeps Monaco out of what the window loads before it paints', () => {
  const monaco = resolve(SOURCE, 'lib/monaco-api.ts')
  const atStart = reachableFrom(resolve(SOURCE, 'main.tsx'))
  expect(atStart).toContain(resolve(SOURCE, 'features/commit-detail/CommitDetailPane.tsx'))
  expect(atStart).not.toContain(monaco)
  expect(reachableFrom(resolve(SOURCE, 'features/monaco-views.ts'))).toContain(monaco)
})
