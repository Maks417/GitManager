import { writeFileSync } from 'fs'
import { join } from 'path'
import { describe, expect, it } from 'vitest'
import type { TagInfo } from '../src/shared/ipc'
import { runGit } from '../src/git-worker/git-runner'
import { readRefs } from '../src/git-worker/ops/branches'
import { getTags } from '../src/git-worker/ops/tags'
import { git, initRepo, trackTempDirs } from './helpers/git-fixture'

const tempDir = trackTempDirs()

describe('readRefs', () => {
  it('lists branches, remote-style upstreams and keeps ahead/behind right as refs move', async () => {
    const dir = await initRepo(tempDir('gm-refs-'))
    await git(dir, 'branch', 'base')
    await git(dir, 'checkout', '-q', '-b', 'feature')
    await git(dir, 'branch', '--set-upstream-to=base')
    await git(dir, 'commit', '-q', '--allow-empty', '-m', 'one')

    const first = await readRefs(dir)
    expect(first.branches.find((b) => b.name === 'feature')).toMatchObject({
      current: true,
      upstream: 'base',
      ahead: 1,
      behind: 0
    })

    // Unchanged refs: same answer, same fingerprint (served from the cache).
    const again = await readRefs(dir)
    expect(again.fingerprint).toBe(first.fingerprint)
    expect(again.branches).toEqual(first.branches)

    await git(dir, 'commit', '-q', '--allow-empty', '-m', 'two')
    await git(dir, 'tag', 'v1')
    const moved = await readRefs(dir)
    expect(moved.branches.find((b) => b.name === 'feature')).toMatchObject({ ahead: 2, behind: 0 })
    expect(moved.fingerprint).not.toBe(first.fingerprint)

    // The upstream gone: no counts, but the configured upstream is still named.
    await git(dir, 'branch', '-D', 'base')
    const gone = await readRefs(dir)
    expect(gone.branches.find((b) => b.name === 'feature')).toMatchObject({ upstream: 'base', ahead: 0, behind: 0 })
    expect(gone.remoteBranches).toEqual([])
  }, 30000)

  it("marks a remote's default branch when Git knows it", async () => {
    const dir = await initRepo(tempDir('gm-refs-'))
    await git(dir, 'update-ref', 'refs/remotes/origin/main', 'HEAD')
    await git(dir, 'update-ref', 'refs/remotes/origin/topic', 'HEAD')
    const defaults = async (): Promise<string[]> =>
      (await readRefs(dir)).remoteBranches.filter((b) => b.isDefault).map((b) => b.name)
    expect(await defaults()).toEqual([])
    await git(dir, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main')
    expect(await defaults()).toEqual(['origin/main'])
  }, 30000)

  it('describes tags by the commit they lead to, and follows them as they change', async () => {
    const dir = await initRepo(tempDir('gm-refs-'))
    const first = (await git(dir, 'rev-parse', 'HEAD')).trim()
    const firstDate = Number(await git(dir, 'log', '-1', '--format=%ct'))
    const tagged = (): Promise<TagInfo[]> => getTags(dir)
    await git(dir, 'tag', 'light')
    await git(dir, 'tag', '-a', '-m', 'First release\n\nWith notes.', 'app/v1')
    await git(dir, 'tag', '-a', '-m', 'Outer', 'nested', 'app/v1')
    await git(dir, 'tag', 'tree', 'HEAD^{tree}')

    const listed = await tagged()
    expect(listed).toEqual([
      { name: 'app/v1', sha: first, annotated: true, date: expect.any(Number) as number, subject: 'First release' },
      { name: 'light', sha: first, annotated: false, date: firstDate, subject: null },
      { name: 'nested', sha: first, annotated: true, date: expect.any(Number) as number, subject: 'Outer' },
      { name: 'tree', sha: null, annotated: false, date: null, subject: null }
    ])
    // Served from the cache.
    expect(await tagged()).toEqual(listed)

    // A tag moved, one added and one deleted since the first listing.
    await git(dir, 'commit', '-q', '--allow-empty', '-m', 'two')
    const second = (await git(dir, 'rev-parse', 'HEAD')).trim()
    await git(dir, 'tag', '-f', 'light')
    await git(dir, 'tag', '-a', '-m', 'Second release', 'app/v2')
    await git(dir, 'tag', '-d', 'nested')
    expect((await tagged()).map((t) => [t.name, t.sha, t.subject])).toEqual([
      ['app/v1', first, 'First release'],
      ['app/v2', second, 'Second release'],
      ['light', second, null],
      ['tree', null, null]
    ])
  }, 30000)

  it('counts the tags, with a fingerprint that follows them alone', async () => {
    const dir = await initRepo(tempDir('gm-refs-'))
    const none = (await readRefs(dir)).tags
    await git(dir, 'tag', 'v1')
    const one = (await readRefs(dir)).tags
    expect([none.count, one.count]).toEqual([0, 1])
    await git(dir, 'commit', '-q', '--allow-empty', '-m', 'two')
    expect((await readRefs(dir)).tags).toEqual(one)
    await git(dir, 'tag', '-f', 'v1')
    const moved = (await readRefs(dir)).tags
    expect(moved.count).toBe(1)
    expect(moved.fingerprint).not.toBe(one.fingerprint)
  }, 30000)

  it('reads empty, signed and odd messages', async () => {
    const dir = await initRepo(tempDir('gm-refs-'))
    const head = (await git(dir, 'rev-parse', 'HEAD')).trim()
    const make = async (name: string, message: string, tagger = 'tagger T <t@example.com> 1700000000 +0100\n'): Promise<void> => {
      const result = await runGit({ cwd: dir, args: ['hash-object', '-t', 'tag', '-w', '--literally', '--stdin'], input: `object ${head}\ntype commit\ntag ${name}\n${tagger}\n${message}` })
      await git(dir, 'update-ref', `refs/tags/${name}`, result.stdout.trim())
    }
    await make('empty', '')
    await make('no-date', 'Old\n', '')
    await make('signed', '-----BEGIN PGP SIGNATURE-----\nabc\n')
    await make('unicode', '\nVersión 1 – 发布\nmore')
    const tags = await getTags(dir)
    expect(tags.map((t) => [t.name, t.annotated, t.sha === head, t.subject])).toEqual([
      ['empty', true, true, null],
      ['no-date', true, true, 'Old'],
      ['signed', true, true, null],
      ['unicode', true, true, 'Versión 1 – 发布']
    ])
    expect(tags[0]!.date).toBe(1700000000)
    expect(tags[1]!.date).toBe(Number(await git(dir, 'log', '-1', '--format=%ct')))
  }, 30000)

  it('still lists every tag when the object of one is missing', async () => {
    const dir = await initRepo(tempDir('gm-refs-'))
    await git(dir, 'tag', 'good')
    writeFileSync(join(dir, '.git', 'refs', 'tags', 'broken'), `${'1'.repeat(40)}\n`)
    const head = (await git(dir, 'rev-parse', 'HEAD')).trim()
    expect((await getTags(dir)).map((t) => [t.name, t.sha])).toEqual([['broken', null], ['good', head]])
    expect((await readRefs(dir)).branches.map((b) => b.name)).toEqual(['main'])
  }, 30000)
})
