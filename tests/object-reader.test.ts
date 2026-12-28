import { existsSync, mkdirSync, rmSync, writeFileSync } from 'fs'
import { join } from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setLogSink, type LogEntry } from '@shared/log'
import { cancelAllGit, GitCancelledError, runGit, stopLongGitIn } from '../src/git-worker/git-runner'
import {
  disableObjectReaders,
  enableObjectReaders,
  holdReadersIn,
  isBatchName,
  readObject,
  readObjectInfo,
  resumeReaders,
  suspendReaders
} from '../src/git-worker/object-reader'
import { getBlame } from '../src/git-worker/ops/file-history'
import { getCommitDetail, getFileDiff, getWorkingTreeDiff } from '../src/git-worker/ops/history'
import { diffBlobs } from '../src/git-worker/ops/patch'
import { createRepoScheduler, normalizeRepoKey } from '../src/git-worker/repo-scheduler'
import { getGitDirs } from '../src/git-worker/ops/shared'
import { git, initRepo, trackTempDirs } from './helpers/git-fixture'

const tempDir = trackTempDirs()
const MAX = 10_000_000
const EMPTY_BLOB = 'e69de29bb2d1d6434b8b29ae775ad8c2e48c5391'

let entries: LogEntry[] = []
const events = (message: string): LogEntry[] => entries.filter((entry) => entry.message === message)
const started = (): number => events('Git object reader started').length
const stopReasons = (): unknown[] => events('Git object reader stopped').map((entry) => entry.details?.reason)
/** One-off Git commands that have ended, by their first argument that is no option. */
const commands = (): string[] =>
  entries.filter((entry) => /^Git command/.test(entry.message)).map((entry) => String((entry.details?.args as string[])[0]))

beforeEach(() => {
  entries = []
  setLogSink('worker', (entry) => entries.push(entry), 'debug')
  enableObjectReaders()
})
// Hooks run last to first, so this comes before the folders are removed.
afterEach(async () => {
  await disableObjectReaders()
  setLogSink('worker', () => undefined, 'error')
})

async function repo(): Promise<string> {
  const dir = await initRepo(tempDir('gm-reader-'))
  await git(dir, 'config', 'core.autocrlf', 'false')
  return dir
}

async function store(dir: string, content: Buffer | string): Promise<string> {
  writeFileSync(join(dir, '.git', 'blob.tmp'), content)
  return (await git(dir, 'hash-object', '-w', '--no-filters', join(dir, '.git', 'blob.tmp'))).trim()
}

/** Bytes of every value, with line feeds and text that looks like an answer of cat-file. */
function bytes(size: number): Buffer {
  const fake = Buffer.from(`\n${EMPTY_BLOB} blob 3\nabc\n${EMPTY_BLOB} missing\n`)
  return Buffer.from(Uint8Array.from({ length: size }, (_, i) => (i % 700 < fake.length ? fake[i % 700]! : (i * 31) % 256)))
}

const readerPid = (): number => Number(events('Git object reader started').at(-1)?.details?.pid)

describe('the framing of answers', () => {
  it('returns exactly the bytes of every object, asked for at the same time', async () => {
    const dir = await repo()
    const sizes = [0, 1, 2, 63, 64, 4095, 4096, 4097, 65_535, 65_536, 65_537, 200_000, 3_000_001]
    const blobs = await Promise.all([Buffer.from('\n'), Buffer.from('no newline'), ...sizes.map(bytes)].map(async (content, i) => {
      const file = join(dir, `${i}.bin`)
      writeFileSync(file, content)
      return { content, id: (await git(dir, 'hash-object', '-w', '--no-filters', file)).trim() }
    }))
    const all = [...blobs, ...[...blobs].reverse()]
    const replies = await Promise.all(all.map(({ id }) => readObject(dir, id, MAX)))
    replies.forEach((reply, i) => {
      const { content } = all[i]!
      expect(reply).toMatchObject({ found: true, type: 'blob', size: content.length })
      expect(reply?.found && reply.content?.equals(content)).toBe(true)
    })
    expect(started()).toBe(1)
  })

  it('tells missing objects and paths apart from found ones, and goes on', async () => {
    const dir = await repo()
    const head = (await git(dir, 'rev-parse', 'HEAD')).trim()
    const [none, noPath, trap, readme, tree] = await Promise.all([
      readObject(dir, '1'.repeat(40), MAX),
      readObject(dir, `${head}:nope.txt`, MAX),
      readObject(dir, `${head}:x blob 5`, MAX),
      readObject(dir, `${head}:README.md`, MAX),
      readObjectInfo(dir, `${head}:`.replace(/:$/, ''))
    ])
    expect([none, noPath, trap]).toEqual([{ found: false }, { found: false }, { found: false }])
    expect(readme?.found && readme.content?.toString()).toBe('# repo\n')
    expect(tree).toMatchObject({ found: true, type: 'commit', content: null })
    expect(started()).toBe(1)
  })

  it('gives only the size of an object over the limit', async () => {
    const dir = await repo()
    const id = await store(dir, bytes(5000))
    expect(await readObject(dir, id, 4999)).toEqual({ found: true, type: 'blob', size: 5000, content: null })
    expect(await readObject(dir, id, 5000)).toMatchObject({ size: 5000, content: bytes(5000) })
  })

  it('takes only names that cannot be read as anything else', async () => {
    const id = 'a'.repeat(40)
    expect([id, `${id}:a b.txt`, `${id}:-x`, 'HEAD:новый.txt', 'f'.repeat(64)].every(isBatchName)).toBe(true)
    const refused = ['', 'abcdef1', '--help', ':file', ':2:file', 'main:file', id.slice(1), `${id}:`, `${id}:a\nb`, `${id}:a\r`, `${id}\n${id}`, `${id}^{tree}`]
    expect(refused.filter(isBatchName)).toEqual([])
    const dir = await repo()
    expect(await readObject(dir, 'main:README.md', MAX)).toBeNull()
    expect(started()).toBe(0)
  })
})

describe('the life of a reader', () => {
  it('starts again when its process was killed, for whoever asks', async () => {
    const dir = await repo()
    const id = await store(dir, 'text')
    await readObject(dir, id, MAX)
    const first = readerPid()
    process.kill(first, 'SIGKILL')
    // Whether the exit is noticed before or while these are asked, all get their answer.
    const replies = await Promise.all([1, 2, 3].map(() => readObject(dir, id, MAX)))
    expect(replies.map((reply) => reply?.found && reply.content?.toString())).toEqual(['text', 'text', 'text'])
    // On Windows the Git behind git.exe can outlive it for a moment and answer these. Once the exit is noticed, the
    // next request starts a new reader.
    await vi.waitFor(async () => {
      expect(await readObject(dir, id, MAX)).toMatchObject({ found: true })
      expect(readerPid()).not.toBe(first)
    })
    expect(started()).toBe(2)
  })

  it('closes after it has been idle, and the next request starts one', async () => {
    enableObjectReaders({ idleMs: 50 })
    const dir = await repo()
    const id = await store(dir, 'text')
    await readObject(dir, id, MAX)
    await vi.waitFor(() => expect(stopReasons()).toEqual(['Idle']))
    expect(await readObject(dir, id, MAX)).toMatchObject({ found: true })
    expect(started()).toBe(2)
  })

  it('is tried only once with a Git that does not know the option', async () => {
    enableObjectReaders({ mode: '--not-in-this-git' })
    const dir = await repo()
    const head = (await git(dir, 'rev-parse', 'HEAD')).trim()
    expect((await getFileDiff(dir, head, 'README.md')).newText).toBe('# repo\n')
    expect((await getFileDiff(dir, head, 'README.md')).newText).toBe('# repo\n')
    expect(started()).toBe(1)
    expect(stopReasons()).toEqual(['Exited with code 129'])
  })

  it('leaves it to the one-off commands when Git does not answer or the app is quitting', async () => {
    const dir = await repo()
    const id = await store(dir, 'text')
    if (process.platform === 'win32') {
      // Starting Git takes far longer than this here.
      enableObjectReaders({ replyTimeoutMs: 0 })
      expect(await readObject(dir, id, MAX)).toBeNull()
    } else {
      // Elsewhere Git can answer within a millisecond, so a running reader is held still.
      await readObject(dir, id, MAX)
      const pid = readerPid()
      process.kill(pid, 'SIGSTOP')
      try {
        enableObjectReaders({ replyTimeoutMs: 50 })
        expect(await readObject(dir, id, MAX)).toBeNull()
      } finally {
        // Held still, it would not act on being stopped either.
        try {
          process.kill(pid, 'SIGCONT')
        } catch {
          // Gone already.
        }
      }
    }
    expect(stopReasons()).toEqual(['No answer'])

    const { closeWrites, reopenWrites } = await import('../src/git-worker/write-tracker')
    enableObjectReaders()
    closeWrites()
    expect(await readObject(dir, id, MAX)).toBeNull()
    reopenWrites()
    expect(await readObject(dir, id, MAX)).toMatchObject({ found: true })
  })

  it('is stopped with every other Git command, which cancels what was asked', async () => {
    const dir = await repo()
    const id = await store(dir, bytes(3_000_000))
    await readObjectInfo(dir, id)
    const asked = expect(readObject(dir, id, MAX)).rejects.toBeInstanceOf(GitCancelledError)
    // `readObject` has asked by then: the reader and the Git directories are known.
    await Promise.resolve().then(() => undefined)
    await new Promise((resolve) => setImmediate(resolve))
    cancelAllGit()
    await asked
    expect(stopReasons()).toEqual(['Cancelled'])
  })

  it('does not count as a command that has been running for long', async () => {
    const dir = await repo()
    await readObjectInfo(dir, (await git(dir, 'rev-parse', 'HEAD')).trim())
    expect(stopLongGitIn(dir, 0)).toBeNull()
  })

  it('sees commits and packs made after it started', async () => {
    const dir = await repo()
    const read = async (name: string): Promise<string | undefined> => {
      const reply = await readObject(dir, name, MAX)
      return reply?.found ? reply.content?.toString() : undefined
    }
    expect(await read('HEAD:README.md')).toBe('# repo\n')
    writeFileSync(join(dir, 'README.md'), 'second\n')
    await git(dir, 'commit', '-am', 'second')
    const second = (await git(dir, 'rev-parse', 'HEAD')).trim()
    expect(await read(`${second}:README.md`)).toBe('second\n')
    expect(await read('HEAD:README.md')).toBe('second\n')

    await git(dir, 'gc', '--prune=now', '--quiet')
    expect(await read(`${second}:README.md`)).toBe('second\n')
    writeFileSync(join(dir, 'README.md'), 'third\n')
    await git(dir, 'commit', '-am', 'third')
    await git(dir, 'gc', '--prune=now', '--quiet')
    expect(await read('HEAD:README.md')).toBe('third\n')
    expect(started()).toBe(1)
  }, 40_000)
})

describe('a reader and the jobs of its repository', () => {
  const inScheduler = () =>
    createRepoScheduler({
      resolveCommonDir: async (path) => (await getGitDirs(path)).commonDir,
      objectReaders: { suspend: suspendReaders, resume: resumeReaders }
    })

  it('is gone before a change starts, for every worktree, and not used while a fetch runs', async () => {
    const dir = await repo()
    const linked = join(tempDir('gm-reader-wt-'), 'linked')
    await git(dir, 'worktree', 'add', '-q', '-b', 'side', linked)
    const id = await store(dir, 'text')
    const scheduler = inScheduler()
    const read = (path: string) => scheduler.schedule('getFileDiff', [path], () => readObject(path, id, MAX))
    await Promise.all([read(dir), read(linked)])
    expect(started()).toBe(2)

    // On Windows a process in the folder would keep it from being removed.
    await scheduler.schedule('removeWorktree', [dir], () => git(dir, 'worktree', 'remove', linked))
    expect(existsSync(linked)).toBe(false)
    expect(stopReasons()).toEqual(Array(2).fill('The repository is about to change'))

    let endFetch = (): void => undefined
    const fetching = scheduler.schedule('fetchRemote', [dir], () => new Promise<void>((resolve) => (endFetch = resolve)))
    expect(await read(dir)).toBeNull()
    endFetch()
    await fetching
    expect(await read(dir)).toMatchObject({ found: true })
  }, 40_000)

  it('waits for the answer under way before a fetch closes it', async () => {
    const dir = await repo()
    const id = await store(dir, bytes(3_000_000))
    await readObjectInfo(dir, id)
    const asked = readObject(dir, id, MAX)
    await new Promise((resolve) => setImmediate(resolve))
    const key = normalizeRepoKey((await getGitDirs(dir)).commonDir)
    await suspendReaders(key)
    resumeReaders(key)
    expect(await asked).toMatchObject({ found: true, size: 3_000_000 })
  })

  it('does not keep the folder from being deleted right after a diff was shown', async () => {
    const dir = join(tempDir('gm-reader-gone-'), 'repo')
    mkdirSync(dir)
    await initRepo(dir)
    await git(dir, 'gc', '--quiet')
    const head = (await git(dir, 'rev-parse', 'HEAD')).trim()
    expect((await getFileDiff(dir, head, 'README.md')).newText).toBe('# repo\n')
    expect(started()).toBe(1)

    holdReadersIn(dir)
    // What the app waits before it moves the folder to the Trash.
    await new Promise((resolve) => setTimeout(resolve, 150))
    // A view that asks once more must not start another one there.
    expect(await readObject(dir, head, MAX)).toBeNull()
    rmSync(dir, { recursive: true })
    expect(existsSync(dir)).toBe(false)
  })
})

describe('the ids in a diff', () => {
  const [a, b, zero] = ['a'.repeat(40), 'b'.repeat(40), '0'.repeat(40)]
  const diff = (...lines: string[]): string => ['diff --git a/x b/x', ...lines, '--- a/x', '+++ b/x', '@@ -1 +1 @@', '-1', '+2', ''].join('\n')

  it('name its two sides, or say nothing', () => {
    expect(diffBlobs(diff(`index ${a}..${b} 100644`))).toEqual({ old: a, new: b })
    expect(diffBlobs(diff('new file mode 100644', `index ${zero}..${b}`))).toEqual({ old: null, new: b })
    expect(diffBlobs(diff('deleted file mode 100644', `index ${a}..${zero}`))).toEqual({ old: a, new: null })
    expect(diffBlobs(`diff --git a/x b/x\nindex ${a}..${b} 100644\nBinary files a/x and b/x differ\n`)).toEqual({ old: a, new: b })
    expect(diffBlobs('')).toBeNull()
    expect(diffBlobs('diff --git a/x b/x\nold mode 100644\nnew mode 100755\n')).toBeNull()
    expect(diffBlobs(diff(`index ${a}..${b} 160000`))).toBeNull()
    expect(diffBlobs(`diff --cc x\nindex ${a},${b}..${zero}\n`)).toBeNull()
    // A file replaced by a link is two diffs.
    expect(diffBlobs(diff('deleted file mode 100644', `index ${a}..${zero}`) + diff('new file mode 120000', `index ${zero}..${b}`))).toBeNull()
    // The file's own text is no header.
    expect(diffBlobs(`diff --git a/x b/x\nold mode 100644\nnew mode 100755\n@@ -1 +1 @@\n-index ${a}..${b}\n+x\n`)).toBeNull()
  })
})

describe('results with a reader and without', () => {
  const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]), bytes(300)])
  const big = 'a line of a long file, пример\n'.repeat(30_000)

  /** Runs `read` with the one-off commands, then with a reader, and compares. */
  async function compare(reads: Record<string, () => Promise<unknown>>): Promise<void> {
    const outcome = (read: () => Promise<unknown>): Promise<unknown> =>
      read().then((value) => ({ value }), (err: Error) => ({ error: err.message }))
    await disableObjectReaders()
    const before: Record<string, unknown> = {}
    for (const [name, read] of Object.entries(reads)) before[name] = await outcome(read)
    expect(started()).toBe(0)
    enableObjectReaders()
    for (const [name, read] of Object.entries(reads)) expect({ [name]: await outcome(read) }).toEqual({ [name]: before[name] })
    expect(started()).toBe(1)
  }

  it('are the same for every file of several commits', async () => {
    const dir = await repo()
    const write = (name: string, content: string | Buffer): void => writeFileSync(join(dir, name), content)
    write('crlf.txt', 'a\r\nb\r\n')
    write('empty.txt', '')
    write('latin1.txt', Buffer.from([0x63, 0x61, 0x66, 0xe9, 0x0a]))
    write('data.bin', bytes(3000))
    write('icon.png', PNG)
    write('пробел и имя.txt', 'привет\n')
    write('-dash.txt', 'dash\n')
    write('moved.txt', 'the same text before and after\n')
    write('becomes', 'a file\n')
    write('big.txt', big)
    await git(dir, 'add', '-A')
    // Entries a Windows work tree cannot have: a link, a submodule, a name with a line feed.
    const link = await store(dir, 'README.md')
    const odd = await store(dir, 'odd\n')
    const commitId = (await git(dir, 'rev-parse', 'HEAD')).trim()
    const added = await runGit({
      cwd: dir,
      args: ['-c', 'core.protectNTFS=false', 'update-index', '-z', '--index-info'],
      input: `120000 ${link}\tlink\x00160000 ${commitId}\tmodule\x00100644 ${odd}\todd\nname.txt\0`
    })
    expect(added.stderr).toBe('')
    await git(dir, 'commit', '-m', 'all kinds')
    write('crlf.txt', 'a\r\nB\r\n')
    write('empty.txt', 'no longer\n')
    write('icon.png', Buffer.concat([PNG, PNG]))
    write('big.txt', `${big}end\n`)
    rmSync(join(dir, 'becomes'))
    mkdirSync(join(dir, 'becomes'))
    write('becomes/inner.txt', 'a folder\n')
    await git(dir, 'mv', 'moved.txt', 'renamed.txt')
    await git(dir, 'add', 'crlf.txt', 'empty.txt', 'icon.png', 'big.txt', 'becomes')
    await git(dir, 'commit', '-m', 'changes')
    const shas = (await git(dir, 'rev-list', 'HEAD')).trim().split('\n')

    const reads: Record<string, () => Promise<unknown>> = {}
    for (const sha of shas) {
      reads[`detail ${sha}`] = () => getCommitDetail(dir, sha)
      for (const file of (await getCommitDetail(dir, sha)).files) {
        reads[`diff ${sha} ${file.path}`] = () => getFileDiff(dir, sha, file.path, 0, file.oldPath)
      }
    }
    expect(Object.keys(reads).length).toBeGreaterThan(20)
    reads.missing = () => getFileDiff(dir, shas[0]!, 'never.txt')
    reads.blame = () => getBlame(dir, 'crlf.txt', shas[0])
    reads.blameBinary = () => getBlame(dir, 'data.bin', shas[0])
    reads.blameMissing = () => getBlame(dir, 'never.txt', shas[0])
    reads.noCommit = () => getCommitDetail(dir, '1'.repeat(40))
    reads.shortId = () => getCommitDetail(dir, shas[0]!.slice(0, 10))
    entries = []
    await compare(reads)
  }, 120_000)

  it('are the same for staged and unstaged versions', async () => {
    const dir = await repo()
    const write = (name: string, content: string | Buffer): void => writeFileSync(join(dir, name), content)
    const files = ['staged.txt', 'both.txt', 'edited.txt', 'deleted.txt', 'unstaged-delete.txt', 'back.txt', 'conflict.txt', 'same.txt', 'emptied.txt', 'mode.txt', 'type.txt']
    for (const name of files) write(name, `${name}\n1\n2\n3\n`)
    write('icon.png', PNG)
    write('data.bin', bytes(500))
    write('big.txt', big)
    await git(dir, 'add', '-A')
    await git(dir, 'commit', '-m', 'base')
    await git(dir, 'checkout', '-q', '-b', 'theirs')
    write('conflict.txt', 'theirs\n')
    await git(dir, 'commit', '-am', 'theirs')
    await git(dir, 'checkout', '-q', 'main')
    write('conflict.txt', 'ours\n')
    await git(dir, 'commit', '-am', 'ours')
    await runGit({ cwd: dir, args: ['merge', 'theirs'] })

    write('staged.txt', 'staged\n')
    write('both.txt', 'both.txt\n1 staged\n2\n3\n')
    write('new.txt', 'new\n')
    write('icon.png', Buffer.concat([PNG, PNG]))
    write('data.bin', bytes(600))
    write('big.txt', `first\n${big}`)
    await git(dir, 'add', 'staged.txt', 'both.txt', 'new.txt', 'icon.png', 'data.bin')
    await git(dir, 'rm', '-q', '--cached', 'deleted.txt', 'back.txt')
    rmSync(join(dir, 'deleted.txt'))
    await git(dir, 'update-index', '--chmod=+x', 'mode.txt')
    await runGit({ cwd: dir, args: ['update-index', '--index-info'], input: `120000 ${await store(dir, 'same.txt')}\ttype.txt\n` })
    write('both.txt', 'both.txt\n1 staged\n2\n3 not\n')
    write('back.txt', 'here again\n')
    write('edited.txt', 'edited.txt\n1\n2 edited\n3\n')
    write('emptied.txt', '')
    write('icon.png', PNG.subarray(0, 100))
    write('data.bin', bytes(700))
    write('untracked.txt', 'untracked\n')
    write('untracked.png', PNG)
    write('intended.txt', 'added with -N\n')
    await git(dir, 'add', '-N', 'intended.txt')
    rmSync(join(dir, 'unstaged-delete.txt'))

    const reads: Record<string, () => Promise<unknown>> = {}
    for (const name of [...files, 'icon.png', 'data.bin', 'big.txt', 'new.txt', 'untracked.txt', 'untracked.png', 'intended.txt', 'never.txt']) {
      for (const side of ['staged', 'unstaged'] as const) reads[`${side} ${name}`] = () => getWorkingTreeDiff(dir, name, side)
    }
    entries = []
    await compare(reads)
  }, 120_000)

  it('start one Git process instead of four or more', async () => {
    const dir = await repo()
    writeFileSync(join(dir, 'README.md'), 'second\n')
    await git(dir, 'commit', '-am', 'second')
    const [head, parent] = (await git(dir, 'rev-list', 'HEAD')).trim().split('\n')
    writeFileSync(join(dir, 'README.md'), 'third\n')
    await getGitDirs(dir)
    await vi.waitFor(() => expect(commands()).toContain('rev-list'))

    entries = []
    await getFileDiff(dir, head!, 'README.md', 0, undefined, parent)
    await getFileDiff(dir, head!, 'README.md', 0, undefined, parent)
    expect(commands()).toEqual([])
    expect(started()).toBe(1)
    await getWorkingTreeDiff(dir, 'README.md', 'unstaged')
    expect(commands()).toEqual(['--literal-pathspecs'])
  })
})
