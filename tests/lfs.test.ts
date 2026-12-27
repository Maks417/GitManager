import { existsSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { join } from 'path'
import { describe, expect, it } from 'vitest'
import { parseLfsPointer } from '@shared/lfs-pointer'
import { runGit } from '../src/git-worker/git-runner'
import {
  commit,
  getBlame,
  getFileDiff,
  getFileHistory,
  getMergeSides,
  getWorkingTreeDiff,
  resolveConflictSide,
  saveMergeResult,
  stagePaths
} from '../src/git-worker/operations'
import { getDiffHunks } from '../src/git-worker/ops/patch'
import { explainError } from '../src/renderer/src/logic/git-error-hints'
import { git, initRepo, lfsPointer, trackTempDirs } from './helpers/git-fixture'

const tempDir = trackTempDirs()
const LIMIT = 60_000
const OID = 'ab'.repeat(32)
const VERSION = 'version https://git-lfs.github.com/spec/v1'
const PNG = Buffer.from('89504e470d0a1a0a0000', 'hex')
const oid = (id: number): string => id.toString(16).padStart(64, '0')

describe('parseLfsPointer', () => {
  it.each([
    ['a pointer', `${VERSION}\noid sha256:${OID}\nsize 12345\n`],
    ['Windows line endings', `${VERSION}\r\noid sha256:${OID}\r\nsize 12345\r\n`],
    ['an extension', `${VERSION}\next-0-foo sha256:${OID}\noid sha256:${OID}\nsize 12345\n`]
  ])('reads %s', (_name, text) => expect(parseLfsPointer(text)).toEqual({ oid: OID, size: 12345 }))

  it.each([
    ['nothing', ''],
    ['a file that only starts like one', `${VERSION}\nis what a pointer starts with.\n`],
    ['another version', `version https://git-lfs.github.com/spec/v2\noid sha256:${OID}\nsize 1\n`],
    ['a longer version line', `${VERSION}0\noid sha256:${OID}\nsize 1\n`],
    ['text before it', `\n${VERSION}\noid sha256:${OID}\nsize 1\n`],
    ['a short id', `${VERSION}\noid sha256:${OID.slice(2)}\nsize 1\n`],
    ['another hash', `${VERSION}\noid md5:${OID}\nsize 1\n`],
    ['no size', `${VERSION}\noid sha256:${OID}\n`],
    ['a negative size', `${VERSION}\noid sha256:${OID}\nsize -1\n`],
    ['a size too large to be one', `${VERSION}\noid sha256:${OID}\nsize 99999999999999999999\n`],
    ['a key twice', `${VERSION}\noid sha256:${OID}\nsize 1\nsize 2\n`],
    ['no last line break', `${VERSION}\noid sha256:${OID}\nsize 1`],
    ['conflict markers', `${VERSION}\n<<<<<<< HEAD\noid sha256:${OID}\nsize 1\n`],
    ['1024 bytes', `${VERSION}\next-0-a ${'x'.repeat(1024)}\noid sha256:${OID}\nsize 1\n`]
  ])('rejects %s', (_name, text) => expect(parseLfsPointer(text)).toBeNull())
})

async function repoWithPointer(name = 'film.bin'): Promise<string> {
  const dir = await initRepo(tempDir('gm-lfs-'))
  await git(dir, 'config', 'core.autocrlf', 'false')
  writeFileSync(join(dir, name), lfsPointer(1, 1000))
  await git(dir, 'add', '-A')
  await git(dir, 'commit', '-m', 'Add it')
  return dir
}

describe('an LFS file', () => {
  it('is described by its sizes and ids on both sides, and in history', async () => {
    const dir = await repoWithPointer()
    writeFileSync(join(dir, 'film.bin'), lfsPointer(2, 2000))
    const lfs = { old: { oid: oid(1), size: 1000 }, new: { oid: oid(2), size: 2000 } }
    const expected = { path: 'film.bin', oldText: '', newText: '', binary: false, lfs }
    expect(await getWorkingTreeDiff(dir, 'film.bin', 'unstaged')).toEqual(expected)
    await stagePaths(dir, ['film.bin'])
    expect(await getWorkingTreeDiff(dir, 'film.bin', 'staged')).toEqual(expected)
    const sha = await commit(dir, 'Change it')
    expect(await getFileDiff(dir, sha, 'film.bin')).toEqual(expected)
    const first = (await git(dir, 'rev-parse', 'HEAD~1')).trim()
    expect((await getFileDiff(dir, first, 'film.bin')).lfs).toEqual({ old: null, new: lfs.old })
    rmSync(join(dir, 'film.bin'))
    expect((await getWorkingTreeDiff(dir, 'film.bin', 'unstaged')).lfs).toEqual({ old: lfs.new, new: null })
  }, LIMIT)

  it('is compared by size with real content, also for an image', async () => {
    const dir = await repoWithPointer('logo.png')
    writeFileSync(join(dir, 'logo.png'), PNG)
    const diff = await getWorkingTreeDiff(dir, 'logo.png', 'unstaged')
    expect(diff.lfs).toEqual({ old: { oid: oid(1), size: 1000 }, new: { oid: null, size: PNG.length } })
    expect(diff).not.toHaveProperty('image')
  }, LIMIT)

  it('cannot be staged in part, though its pointer is text', async () => {
    const dir = await repoWithPointer()
    writeFileSync(join(dir, 'film.bin'), lfsPointer(2, 2000))
    expect(await getDiffHunks(dir, 'film.bin', 'unstaged')).toBeUndefined()
    expect(await git(dir, 'diff', '--cached', '--name-only')).toBe('')
  }, LIMIT)

  it('has a history but no blame', async () => {
    const dir = await repoWithPointer()
    expect(await getFileHistory(dir, 'film.bin')).toBeTruthy()
    await expect(getBlame(dir, 'film.bin')).rejects.toThrow(/Git LFS/)
  }, LIMIT)

  it('is taken whole from one side of a conflict', async () => {
    const dir = await repoWithPointer()
    await git(dir, 'checkout', '-q', '-b', 'other')
    writeFileSync(join(dir, 'film.bin'), lfsPointer(2, 2000))
    await git(dir, 'commit', '-am', 'theirs')
    await git(dir, 'checkout', '-q', 'main')
    writeFileSync(join(dir, 'film.bin'), lfsPointer(3, 3000))
    await git(dir, 'commit', '-am', 'ours')
    await runGit({ cwd: dir, args: ['merge', 'other'] })
    expect(await getMergeSides(dir, 'film.bin')).toMatchObject({
      ours: '', result: '', lfs: { ours: { oid: oid(3), size: 3000 }, theirs: { oid: oid(2), size: 2000 } }
    })
    await expect(saveMergeResult(dir, 'film.bin', 'text')).rejects.toThrow(/Git LFS/)
    await resolveConflictSide(dir, 'film.bin', 'theirs')
    expect(await git(dir, 'show', ':film.bin')).toBe(lfsPointer(2, 2000))
  }, LIMIT)
})

describe('the filters of Git LFS', () => {
  async function filtered(clean: string): Promise<string> {
    const dir = await initRepo(tempDir('gm-lfs-filter-'))
    await git(dir, 'config', 'core.autocrlf', 'false')
    writeFileSync(join(dir, '.gitattributes'), '*.bin filter=lfs diff=lfs merge=lfs -text\n')
    await git(dir, 'add', '-A')
    await git(dir, 'commit', '-m', 'Track *.bin')
    await git(dir, 'config', 'filter.lfs.clean', clean)
    await git(dir, 'config', 'filter.lfs.required', 'true')
    return dir
  }

  it('make the pointer when the app stages', async () => {
    const dir = await filtered('true')
    const script = join(dir, '.git', 'clean.sh').replace(/\\/g, '/')
    const ran = join(dir, '.git', 'ran.txt').replace(/\\/g, '/')
    writeFileSync(script, `cat >/dev/null\necho ran >> "${ran}"\nprintf '${lfsPointer(7, 10).replace(/\n/g, '\\n')}'\n`)
    await git(dir, 'config', 'filter.lfs.clean', `sh "${script}"`)
    writeFileSync(join(dir, 'a.bin'), 'real content\n')
    await stagePaths(dir, ['a.bin'])
    expect(await git(dir, 'show', ':a.bin')).toBe(lfsPointer(7, 10))
    expect(existsSync(ran)).toBe(true)
    expect(readFileSync(join(dir, 'a.bin'), 'utf8')).toBe('real content\n')
    expect((await getWorkingTreeDiff(dir, 'a.bin', 'staged')).lfs).toEqual({ old: null, new: { oid: oid(7), size: 10 } })
    await commit(dir, 'Add a.bin')
    // Blame reads the real file through the filter, so it is about the pointer too.
    await expect(getBlame(dir, 'a.bin')).rejects.toThrow(/Git LFS/)
  }, LIMIT)

  it('are explained when Git LFS is not installed', async () => {
    const dir = await filtered('git-lfs-gm-absent clean -- %f')
    writeFileSync(join(dir, 'a.bin'), PNG)
    const error = await stagePaths(dir, ['a.bin']).then(() => null, (err: unknown) => err as Error)
    // The name of a program that is surely absent, put back to what Git LFS sets.
    const raw = error!.message.replaceAll('git-lfs-gm-absent', 'git-lfs')
    expect(raw).toMatch(/not found/)
    expect(JSON.stringify(explainError(raw))).toMatch(/uses Git LFS, which is not installed/)
  }, LIMIT)
})
