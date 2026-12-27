import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'fs'
import { join } from 'path'
import { describe, expect, it } from 'vitest'
import { getStashFileDiff, getStashFiles, listStashes, stashPop, stashSave } from '../src/git-worker/operations'
import { git, initRepo, trackTempDirs } from './helpers/git-fixture'

const temp = trackTempDirs()
const write = (repo: string, path: string, data: string | Buffer): void => writeFileSync(join(repo, path), data)
const read = (repo: string, path: string): string => readFileSync(join(repo, path), 'utf8').replace(/\r\n/g, '\n')

async function repoWith(files: Record<string, string | Buffer>): Promise<string> {
  const repo = await initRepo(temp('gm-stash-'))
  await git(repo, 'config', 'core.autocrlf', 'false')
  for (const [path, data] of Object.entries(files)) write(repo, path, data)
  await git(repo, 'add', '-A')
  await git(repo, 'commit', '-m', 'files')
  return repo
}

describe('stashing with options', () => {
  it('saves the message on one line, also one that looks like an option', async () => {
    const repo = await repoWith({ 'a.txt': 'a\n' })
    write(repo, 'a.txt', 'b\n')
    await stashSave(repo, '  --all\nof it ')
    expect((await listStashes(repo))[0]!.message).toBe('On main: --all of it')
  }, 30000)

  it('takes untracked files unless told not to', async () => {
    const repo = await repoWith({ 'a.txt': 'a\n' })
    write(repo, 'a.txt', 'b\n')
    write(repo, 'new.txt', 'new\n')
    await stashSave(repo, undefined, { includeUntracked: false })
    expect(read(repo, 'a.txt')).toBe('a\n')
    expect(existsSync(join(repo, 'new.txt'))).toBe(true)

    await expect(stashSave(repo, undefined, { includeUntracked: false })).rejects.toThrow(/only untracked files/)
    expect(await listStashes(repo)).toHaveLength(1)

    await stashSave(repo)
    expect(existsSync(join(repo, 'new.txt'))).toBe(false)
    await expect(stashSave(repo)).rejects.toThrow(/no changes to save/)
    expect(await listStashes(repo)).toHaveLength(2)
  }, 30000)

  it('keeps staged changes, deletions included, and pops cleanly once they are committed', async () => {
    const repo = await repoWith({ 'a.txt': 'a\n', 'b.txt': 'b\n', 'gone.txt': 'gone\n' })
    write(repo, 'a.txt', 'staged\n')
    await git(repo, 'add', 'a.txt')
    await git(repo, 'rm', '-q', 'gone.txt')
    write(repo, 'b.txt', 'unstaged\n')
    write(repo, 'new.txt', 'new\n')
    await stashSave(repo, 'rest', { keepStaged: true })

    expect((await git(repo, 'status', '--porcelain')).trimEnd().split('\n')).toEqual(['M  a.txt', 'D  gone.txt'])
    expect(read(repo, 'a.txt')).toBe('staged\n')
    expect(read(repo, 'b.txt')).toBe('b\n')
    expect(existsSync(join(repo, 'new.txt'))).toBe(false)

    await git(repo, 'commit', '-m', 'staged part')
    const [stash] = await listStashes(repo)
    await stashPop(repo, stash!.reflogSelector, stash!.sha)
    expect(read(repo, 'b.txt')).toBe('unstaged\n')
    expect(read(repo, 'new.txt')).toBe('new\n')
    expect(existsSync(join(repo, 'gone.txt'))).toBe(false)
  }, 30000)
})

describe('files in a stash', () => {
  const longText = Array.from({ length: 20 }, (_, i) => `line ${i}`).join('\n') + '\n'

  it('lists tracked, staged, renamed, binary and untracked files with their diffs', async () => {
    const repo = await repoWith({
      'tracked.txt': 'old\n',
      'staged.txt': 'old\n',
      'before.txt': longText,
      'data.bin': Buffer.from([0, 1, 2]),
      'deleted.txt': 'bye\n'
    })
    write(repo, 'tracked.txt', 'new\n')
    write(repo, 'staged.txt', 'staged\n')
    renameSync(join(repo, 'before.txt'), join(repo, 'äfter name.txt'))
    write(repo, 'data.bin', Buffer.from([0, 9, 9]))
    rmSync(join(repo, 'deleted.txt'))
    await git(repo, 'add', '-A')
    await git(repo, 'reset', '-q', '--', 'tracked.txt')
    write(repo, 'untracked file.txt', 'fresh\n')
    await stashSave(repo, 'all kinds')
    const { reflogSelector: ref, sha } = (await listStashes(repo))[0]!

    const { files, omittedFiles } = await getStashFiles(repo, ref, sha)
    expect(omittedFiles).toBeUndefined()
    expect(files.at(-1)).toEqual({ path: 'untracked file.txt', status: 'added', untracked: true })
    expect([...files].sort((a, b) => (a.path < b.path ? -1 : 1))).toEqual([
      { path: 'data.bin', status: 'modified' },
      { path: 'deleted.txt', status: 'deleted' },
      { path: 'staged.txt', status: 'modified' },
      { path: 'tracked.txt', status: 'modified' },
      { path: 'untracked file.txt', status: 'added', untracked: true },
      { path: 'äfter name.txt', oldPath: 'before.txt', status: 'renamed' }
    ])

    const diffOf = (path: string, more: { oldPath?: string; untracked?: boolean } = {}) =>
      getStashFileDiff(repo, { repoPath: repo, ref, sha, path, ...more })
    expect(await diffOf('tracked.txt')).toMatchObject({ oldText: 'old\n', newText: 'new\n', binary: false })
    expect(await diffOf('staged.txt')).toMatchObject({ oldText: 'old\n', newText: 'staged\n' })
    expect(await diffOf('deleted.txt')).toMatchObject({ oldText: 'bye\n', newText: '' })
    expect(await diffOf('äfter name.txt', { oldPath: 'before.txt' })).toMatchObject({ oldText: longText, newText: longText })
    expect(await diffOf('data.bin')).toMatchObject({ binary: true, oldText: '', newText: '' })
    expect(await diffOf('untracked file.txt', { untracked: true })).toMatchObject({ oldText: '', newText: 'fresh\n' })
    await expect(diffOf('../outside.txt')).rejects.toThrow(/outside the repository/)
  }, 30000)

  it('reads a stash without untracked files, and one with nothing else', async () => {
    const repo = await repoWith({ 'a.txt': 'a\n' })
    write(repo, 'a.txt', 'b\n')
    await git(repo, 'stash', 'push')
    write(repo, 'new.txt', 'new\n')
    await stashSave(repo)
    const [untracked, tracked] = await listStashes(repo)
    expect((await getStashFiles(repo, untracked!.reflogSelector, untracked!.sha)).files).toEqual([
      { path: 'new.txt', status: 'added', untracked: true }
    ])
    expect((await getStashFiles(repo, tracked!.reflogSelector, tracked!.sha)).files).toEqual([
      { path: 'a.txt', status: 'modified' }
    ])
    await expect(
      getStashFileDiff(repo, {
        repoPath: repo, ref: tracked!.reflogSelector, sha: tracked!.sha, path: 'new.txt', untracked: true
      })
    ).rejects.toThrow(/no untracked files/)
  }, 30000)

  it('refuses when the position now names another stash', async () => {
    const repo = await repoWith({ 'a.txt': 'a\n' })
    write(repo, 'a.txt', 'first\n')
    await stashSave(repo, 'first')
    const [first] = await listStashes(repo)
    write(repo, 'a.txt', 'second\n')
    await git(repo, 'stash', 'push', '-m', 'second')
    const { reflogSelector: ref, sha } = first!
    await expect(getStashFiles(repo, ref, sha)).rejects.toThrow(/stash list has changed/)
    await expect(getStashFileDiff(repo, { repoPath: repo, ref, sha, path: 'a.txt' })).rejects.toThrow(
      /stash list has changed/
    )
    await expect(getStashFiles(repo, '--index', sha)).rejects.toThrow(/Invalid stash reference/)
  }, 30000)
})
