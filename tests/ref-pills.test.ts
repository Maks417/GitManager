import { describe, expect, it } from 'vitest'
import type { CommitRef } from '../src/shared/ipc'
import { refPills } from '../src/renderer/src/logic/ref-pills'

const head = (branch?: string): CommitRef => ({ name: branch ? `HEAD → ${branch}` : 'HEAD', type: 'head' })
const local = (name: string): CommitRef => ({ name, type: 'local' })
const remote = (name: string): CommitRef => ({ name, type: 'remote' })
const tag = (name: string): CommitRef => ({ name, type: 'tag' })
const all = (refs: CommitRef[], isHead = false): string[] =>
  refPills(refs, isHead, 99).shown.map((p) => `${p.kind}:${p.name}${p.remote ? `+${p.remote}` : ''}`)

describe('refPills', () => {
  it('has nothing for a commit without refs', () => {
    expect(refPills([], false)).toEqual({ shown: [], hidden: [] })
  })

  it('orders the current branch, local branches, remote branches and tags', () => {
    expect(all([tag('v1'), remote('origin/x'), local('b'), local('a'), head('main')], true)).toEqual([
      'current:main',
      'local:b',
      'local:a',
      'remote:origin/x',
      'tag:v1'
    ])
  })

  it('shows a detached HEAD, also when only the row knows about it', () => {
    expect(all([local('main'), head()], true)).toEqual(['head:HEAD', 'local:main'])
    expect(all([], true)).toEqual(['head:HEAD'])
  })

  it('joins a branch and its namesake on a remote', () => {
    expect(all([head('main'), remote('origin/main')], true)).toEqual(['current:main+origin'])
    expect(all([local('feature/a'), remote('origin/feature/a'), remote('origin/a')])).toEqual([
      'local:feature/a+origin',
      'remote:origin/a'
    ])
    expect(refPills([local('dev'), remote('origin/dev')], false).shown[0]!.description).toBe(
      'Local branch: dev, also on origin'
    )
  })

  it('joins origin first and keeps other remotes and tags of the same name apart', () => {
    expect(all([local('main'), remote('fork/main'), remote('origin/main'), tag('main')])).toEqual([
      'local:main+origin',
      'remote:fork/main',
      'tag:main'
    ])
  })

  it("leaves out a remote's HEAD pointer", () => {
    expect(all([remote('origin/HEAD'), remote('origin/main')])).toEqual(['remote:origin/main'])
  })

  it('hides what is over the limit, the least important first', () => {
    const { shown, hidden } = refPills([tag('v1'), tag('v2'), remote('origin/x'), local('a'), head('main')], true)
    expect(shown.map((p) => p.name)).toEqual(['main', 'a', 'origin/x'])
    expect(hidden.map((p) => p.description)).toEqual(['Tag: v1', 'Tag: v2'])
  })
})
