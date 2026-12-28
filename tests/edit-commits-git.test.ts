import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs'
import { join } from 'path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { EditStep } from '@shared/edit-commits'
import type { EditCommitsResult } from '@shared/ipc'
import {
  editCommits,
  getEditableCommits,
  getRecoveryEntries,
  isRebaseInProgress,
  listConflictFiles,
  rebaseAbort,
  rebaseContinue,
  rebaseOnto,
  rebaseSkip
} from '../src/git-worker/operations'
import { runGit } from '../src/git-worker/git-runner'
import { git, initRepo, trackTempDirs } from './helpers/git-fixture'

const tempDir = trackTempDirs()
afterEach(() => vi.unstubAllEnvs())
const TIMEOUT = 60000

/** Commit a message as it is, byte for byte. */
async function commitExactly(dir: string, message: string): Promise<string> {
  await git(dir, 'add', '-A')
  const result = await runGit({ cwd: dir, args: ['commit', '-q', '--cleanup=verbatim', '--allow-empty', '-F', '-'], input: message })
  if (result.code !== 0) throw new Error(result.stderr)
  return (await git(dir, 'rev-parse', 'HEAD')).trim()
}

/** `Initial commit`, then one commit for each name, each adding the file `<name>.txt`. */
async function repoWith(names: string[], folder = 'repo'): Promise<{ dir: string; shas: string[] }> {
  const dir = join(tempDir('gm-edit-'), folder)
  mkdirSync(dir)
  await initRepo(dir)
  await git(dir, 'config', 'core.autocrlf', 'false')
  const shas: string[] = []
  for (const name of names) {
    writeFileSync(join(dir, `${name}.txt`), `${name}\n`)
    shas.push(await commitExactly(dir, `${name}\n`))
  }
  return { dir, shas }
}

/** Two commits that change the same line, so that swapping them conflicts. */
async function conflictingRepo(): Promise<{ dir: string; shas: string[] }> {
  const { dir, shas } = await repoWith(['base'])
  for (const text of ['one', 'two']) {
    writeFileSync(join(dir, 'base.txt'), `${text}\n`)
    shas.push(await commitExactly(dir, `${text}\n`))
  }
  return { dir, shas }
}

const tip = async (dir: string): Promise<string> => (await git(dir, 'rev-parse', 'HEAD')).trim()
const subjects = async (dir: string): Promise<string[]> =>
  (await git(dir, 'log', '--reverse', '--format=%s')).trim().split('\n').slice(1)
const messageOf = async (dir: string, rev = 'HEAD'): Promise<string> =>
  (await git(dir, 'cat-file', 'commit', rev)).replace(/^[\s\S]*?\n\n/, '')
const read = (dir: string, file: string): string => readFileSync(join(dir, file), 'utf8')

async function edit(dir: string, steps: EditStep[], from = steps[0]!.sha): Promise<EditCommitsResult> {
  return editCommits(dir, { from, headSha: await tip(dir), steps })
}
const step = (sha: string | undefined, action: EditStep['action'] = 'keep', message?: string): EditStep => ({ sha: sha!, action, message })

const HOSTILE = [
  'It\'s a "test" of `whoami` $(whoami) ${HOME} %s %n \\n \\',
  '',
  '# a heading, not a comment',
  '; another one',
  '',
  '',
  'Grüße, 日本語 🎉  ',
  '\ttab',
  '# last line',
  ''
].join('\n')

describe('reading the commits to edit', () => {
  it('lists them oldest first, with whole messages and what is on a remote', async () => {
    const { dir, shas } = await repoWith(['a', 'b'])
    await git(dir, 'update-ref', 'refs/remotes/origin/main', shas[0]!)
    writeFileSync(join(dir, 'c.txt'), 'c\n')
    const last = await commitExactly(dir, HOSTILE)
    const range = await getEditableCommits(dir, shas[0]!)
    expect(range).toMatchObject({ branch: 'main', headSha: last, blockedByChanges: false })
    expect(range.commits.map((c) => [c.sha, c.message, c.onRemote])).toEqual([
      [shas[0], 'a', true],
      [shas[1], 'b', false],
      [last, HOSTILE.trimEnd(), false]
    ])
    expect(range.commits[0]).toMatchObject({ authorName: 'Test User', shortSha: shas[0]!.slice(0, 7) })
  }, TIMEOUT)

  it('refuses a merge in between, a commit elsewhere, a detached HEAD and too many commits', async () => {
    const { dir, shas } = await repoWith(['a', 'b'])
    await git(dir, 'checkout', '-q', '-b', 'side', shas[0]!)
    const side = await commitExactly(dir, 'side\n')
    await git(dir, 'checkout', '-q', 'main')
    await expect(getEditableCommits(dir, side)).rejects.toThrow('This commit is not on main.')
    await git(dir, 'merge', '-q', '--no-edit', 'side')
    const merge = await tip(dir)
    for (const from of [shas[1]!, merge]) await expect(getEditableCommits(dir, from)).rejects.toThrow(/merge commit/)
    await expect(edit(dir, [step(shas[1]), step(merge)])).rejects.toThrow(/merge commit/)
    const after = await commitExactly(dir, 'after\n')
    expect((await getEditableCommits(dir, after)).commits).toHaveLength(1)
    await git(dir, 'checkout', '-q', '--detach')
    await expect(getEditableCommits(dir, after)).rejects.toThrow(/detached/)
    await expect(getEditableCommits(dir, '--all')).rejects.toThrow(/Invalid commit id/)
  }, TIMEOUT)
})

describe('editing commits', () => {
  it('reorders, and keeps a backup of the old tip', async () => {
    const { dir, shas: [a, b, c] } = await repoWith(['a', 'b', 'c'])
    const result = await edit(dir, [step(c), step(a), step(b)], a)
    expect(result).toEqual({ conflicts: [], editedHead: await tip(dir) })
    expect(await subjects(dir)).toEqual(['c', 'a', 'b'])
    expect(await git(dir, 'status', '--porcelain')).toBe('')
    const { saved } = await getRecoveryEntries(dir)
    expect(saved).toMatchObject([{ sha: c, kind: 'commit', label: 'Before editing 3 commits' }])
  }, TIMEOUT)

  it('squashes with an edited message, once for the group', async () => {
    const { dir, shas: [a, b, c, d] } = await repoWith(['a', 'b', 'c', 'd'])
    await edit(dir, [step(a, 'keep', HOSTILE), step(b, 'squash'), step(c, 'fixup'), step(d)])
    expect(await messageOf(dir, 'HEAD~1')).toBe(HOSTILE)
    expect(await subjects(dir)).toHaveLength(2)
    expect(await git(dir, 'show', '--name-only', '--format=', 'HEAD~1')).toBe('a.txt\nb.txt\nc.txt\n')
  }, TIMEOUT)

  it('fixes up and keeps the first message', async () => {
    const { dir } = await repoWith([])
    writeFileSync(join(dir, 'a.txt'), 'a\n')
    const a = await commitExactly(dir, HOSTILE)
    writeFileSync(join(dir, 'b.txt'), 'b\n')
    const b = await commitExactly(dir, 'b\n')
    await edit(dir, [step(a), step(b, 'fixup')])
    expect(await messageOf(dir)).toBe(HOSTILE)
    expect(await subjects(dir)).toHaveLength(1)
  }, TIMEOUT)

  it('rewords byte for byte, and leaves the other messages alone', async () => {
    const { dir, shas: [a] } = await repoWith(['a'])
    writeFileSync(join(dir, 'b.txt'), 'b\n')
    const b = await commitExactly(dir, HOSTILE)
    await edit(dir, [step(a, 'reword', HOSTILE), step(b)])
    expect(await messageOf(dir, 'HEAD~1')).toBe(HOSTILE)
    expect(await messageOf(dir)).toBe(HOSTILE)
  }, TIMEOUT)

  it('drops, and does all of it at once', async () => {
    const { dir, shas: [a, b, c, d, e] } = await repoWith(['a', 'b', 'c', 'd', 'e'])
    await edit(dir, [step(e, 'reword', 'e, reworded'), step(b, 'fixup'), step(c, 'drop'), step(a, 'keep', 'a and d'), step(d, 'squash')], a)
    expect(await subjects(dir)).toEqual(['e, reworded', 'a and d'])
    expect(await git(dir, 'ls-files')).toBe('README.md\na.txt\nb.txt\nd.txt\ne.txt\n')
  }, TIMEOUT)

  it('edits the first commit of the repository', async () => {
    const { dir, shas: [a] } = await repoWith(['a'])
    const root = (await git(dir, 'rev-list', '--max-parents=0', 'HEAD')).trim()
    await edit(dir, [step(root, 'reword', 'Start'), step(a)])
    expect((await git(dir, 'log', '--format=%s')).trim()).toBe('a\nStart')
    await edit(dir, [step(await tip(dir)), step((await git(dir, 'rev-parse', 'HEAD~1')).trim(), 'fixup')], (await git(dir, 'rev-parse', 'HEAD~1')).trim())
    expect((await git(dir, 'log', '--format=%s')).trim()).toBe('a')
  }, TIMEOUT)

  it('works in a folder with spaces, quotes and other alphabets, and in a worktree of it', async () => {
    const { dir, shas: [a, b] } = await repoWith(['a', 'b'], "it's größe 日本 $HOME")
    await edit(dir, [step(b, 'reword', 'b first'), step(a)], a)
    expect(await subjects(dir)).toEqual(['b first', 'a'])
    const wt = join(tempDir('gm-edit-wt-'), 'ünter wegs')
    await git(dir, 'worktree', 'add', '-q', '-b', 'topic', wt)
    const [first, second] = (await git(wt, 'rev-list', '--reverse', '-n', '2', 'HEAD')).trim().split('\n')
    await edit(wt, [step(first, 'keep', 'both'), step(second, 'squash')])
    expect(await subjects(wt)).toEqual(['both'])
    expect(await subjects(dir)).toEqual(['b first', 'a'])
  }, TIMEOUT)

  it.each<[string, [string, string][]]>([
    ['settings that change the list', [['rebase.autoSquash', 'true'], ['rebase.missingCommitsCheck', 'error'], ['rebase.abbreviateCommands', 'true'], ['rebase.instructionFormat', '%B%n%an'], ['rebase.updateRefs', 'true'], ['rebase.rebaseMerges', 'true'], ['core.commentChar', 'auto']]],
    ['settings that change messages', [['core.commentChar', ';'], ['commit.cleanup', 'scissors'], ['commit.verbose', 'true'], ['core.editor', 'false'], ['sequence.editor', 'false'], ['i18n.commitEncoding', 'ISO-8859-1']]]
  ])('is not thrown off by %s', async (_name, settings) => {
    vi.stubEnv('GIT_EDITOR', 'false')
    vi.stubEnv('GIT_SEQUENCE_EDITOR', 'false')
    const { dir, shas: [a, b, c] } = await repoWith(['a', 'b', 'c'])
    writeFileSync(join(dir, 'd.txt'), 'd\n')
    const d = await commitExactly(dir, 'fixup! a\n')
    await git(dir, 'branch', 'stays', b!)
    for (const [key, value] of settings) await git(dir, 'config', key, value)
    await edit(dir, [step(b, 'keep', HOSTILE), step(a, 'squash'), step(c, 'drop'), step(d)], a)
    expect(await messageOf(dir, 'HEAD~1')).toBe(HOSTILE)
    expect(await subjects(dir)).toEqual([expect.stringContaining("It's"), 'fixup! a'])
    expect((await git(dir, 'rev-parse', 'stays')).trim()).toBe(b)
  }, TIMEOUT)

  it('keeps commits that end up without changes', async () => {
    const { dir, shas: [a] } = await repoWith(['a'])
    await git(dir, 'rm', '-q', 'a.txt')
    const undo = await commitExactly(dir, 'undo a\n')
    writeFileSync(join(dir, 'b.txt'), 'b\n')
    const b = await commitExactly(dir, 'b\n')
    // Together the first two change nothing.
    await edit(dir, [step(a, 'keep', '# nothing left'), step(undo, 'squash'), step(b)])
    expect(await isRebaseInProgress(dir)).toBe(false)
    expect(await subjects(dir)).toEqual(['# nothing left', 'b'])
    expect(await messageOf(dir, 'HEAD~1')).toBe('# nothing left\n')

    // `again` makes the change `same` makes, so after it `same` has none.
    await git(dir, 'checkout', '-q', '-b', 'twice')
    writeFileSync(join(dir, 'x.txt'), 'x\n')
    const x = await commitExactly(dir, 'x\n')
    await git(dir, 'rm', '-q', 'x.txt')
    const gone = await commitExactly(dir, 'gone\n')
    writeFileSync(join(dir, 'x.txt'), 'x\n')
    const again = await commitExactly(dir, 'again\n')
    await edit(dir, [step(x), step(gone, 'drop'), step(again)])
    expect(await isRebaseInProgress(dir)).toBe(false)
    expect((await subjects(dir)).slice(-2)).toEqual(['x', 'again'])
  }, TIMEOUT)

  it('refuses what the user did not see, uncommitted changes and impossible lists, and changes nothing', async () => {
    const { dir, shas: [a, b, c] } = await repoWith(['a', 'b', 'c'])
    const run = (steps: EditStep[], headSha = c!): Promise<unknown> => editCommits(dir, { from: a!, headSha, steps })
    await expect(run([step(a), step(b), step(c, 'drop')], b)).rejects.toThrow(/branch changed/)
    await expect(run([step(a), step(c, 'drop')])).rejects.toThrow(/branch changed/)
    await expect(run([step(a), step(b), step(b)])).rejects.toThrow(/branch changed/)
    await expect(run([step(a, 'fixup'), step(b), step(c)])).rejects.toThrow(/cannot be Fixup/)
    await expect(run([step('--exec=x'), step(b), step(c)])).rejects.toThrow(/Invalid commit id/)
    writeFileSync(join(dir, 'a.txt'), 'edited\n')
    expect((await getEditableCommits(dir, a!)).blockedByChanges).toBe(true)
    await expect(run([step(b), step(a), step(c)])).rejects.toThrow(/Commit or stash/)
    expect(await tip(dir)).toBe(c)
    expect(read(dir, 'a.txt')).toBe('edited\n')
    expect((await getRecoveryEntries(dir)).saved).toEqual([])

    await git(dir, 'config', 'rebase.autoStash', 'true')
    expect((await getEditableCommits(dir, a!)).blockedByChanges).toBe(false)
    await run([step(b), step(a), step(c)])
    expect(await subjects(dir)).toEqual(['b', 'a', 'c'])
    expect(read(dir, 'a.txt')).toBe('edited\n')
  }, TIMEOUT)
})

describe('stopping part way', () => {
  it('stops on a conflict, continues without an editor, and keeps the new messages', async () => {
    vi.stubEnv('GIT_EDITOR', 'false')
    const { dir, shas: [base, one, two] } = await conflictingRepo()
    const result = await edit(dir, [step(base), step(two, 'reword', HOSTILE), step(one)])
    expect(result).toEqual({ conflicts: ['base.txt'] })
    expect(await isRebaseInProgress(dir)).toBe(true)
    expect(await listConflictFiles(dir)).toMatchObject([{ path: 'base.txt' }])
    await expect(getEditableCommits(dir, base!)).rejects.toThrow(/detached|rebase is in progress/)

    writeFileSync(join(dir, 'base.txt'), 'two\n')
    await git(dir, 'add', '-A')
    expect(await rebaseContinue(dir)).toEqual({ conflicts: ['base.txt'] })
    writeFileSync(join(dir, 'base.txt'), 'one and two\n')
    await git(dir, 'add', '-A')
    expect(await rebaseContinue(dir)).toEqual({ conflicts: [], editedHead: await tip(dir) })
    expect(await isRebaseInProgress(dir)).toBe(false)
    expect(await messageOf(dir, 'HEAD~1')).toBe(HOSTILE)
    expect(await messageOf(dir)).toBe('one\n')
    expect(read(dir, 'base.txt')).toBe('one and two\n')
  }, TIMEOUT)

  it('aborts back to where the branch was', async () => {
    const { dir, shas: [base, one, two] } = await conflictingRepo()
    writeFileSync(join(dir, 'new.txt'), 'untracked\n')
    await edit(dir, [step(base), step(two), step(one)])
    await rebaseAbort(dir)
    expect(await isRebaseInProgress(dir)).toBe(false)
    expect(await tip(dir)).toBe(two)
    expect((await git(dir, 'branch', '--show-current')).trim()).toBe('main')
    expect(read(dir, 'base.txt')).toBe('two\n')
    expect(await git(dir, 'status', '--porcelain')).toBe('?? new.txt\n')
  }, TIMEOUT)

  it('keeps the group message when a commit in the middle of it conflicts', async () => {
    const { dir, shas: [base, one, two] } = await conflictingRepo()
    writeFileSync(join(dir, 'c.txt'), 'c\n')
    const c = await commitExactly(dir, '# c\n')
    await edit(dir, [step(base, 'keep', HOSTILE), step(two, 'squash'), step(c, 'squash'), step(one)])
    writeFileSync(join(dir, 'base.txt'), 'two\n')
    await git(dir, 'add', '-A')
    expect(await rebaseContinue(dir)).toEqual({ conflicts: ['base.txt'] })
    expect(await messageOf(dir)).toBe(HOSTILE)
    expect(await rebaseSkip(dir)).toMatchObject({ conflicts: [] })
    expect(await subjects(dir)).toHaveLength(1)
    expect(await messageOf(dir)).toBe(HOSTILE)
  }, TIMEOUT)

  it('gives no other commit the message of one that is skipped, and keeps a new message when a later one is', async () => {
    const { dir, shas: [base, one, two] } = await conflictingRepo()
    await edit(dir, [step(base), step(two, 'reword', 'never used'), step(one)])
    expect(await rebaseSkip(dir)).toMatchObject({ conflicts: [] })
    expect(await subjects(dir)).toEqual(['base', 'one'])

    await git(dir, 'reset', '-q', '--hard', two!)
    await edit(dir, [step(base, 'reword', 'new base'), step(two, 'fixup'), step(one)])
    expect(await rebaseSkip(dir)).toMatchObject({ conflicts: [] })
    expect(await subjects(dir)).toEqual(['new base', 'one'])
  }, TIMEOUT)

  it('runs the hooks, and asks them again for a message they refused', async () => {
    const { dir, shas: [a, b] } = await repoWith(['a', 'b'])
    const hook = join(dir, '.git', 'hooks', 'commit-msg')
    mkdirSync(join(dir, '.git', 'hooks'), { recursive: true })
    writeFileSync(hook, '#!/bin/sh\n[ -f .git/allow ] && exit 0\necho "needs a ticket" >&2\nexit 1\n')
    chmodSync(hook, 0o755)
    const result = await edit(dir, [step(a, 'reword', HOSTILE), step(b)])
    expect(result.conflicts).toEqual([])
    expect(result.stopped).toContain('needs a ticket')
    await expect(rebaseContinue(dir)).rejects.toThrow('needs a ticket')
    expect(await isRebaseInProgress(dir)).toBe(true)

    writeFileSync(join(dir, '.git', 'allow'), '')
    expect(await rebaseContinue(dir)).toMatchObject({ conflicts: [] })
    expect(await subjects(dir)).toHaveLength(2)
    expect(await messageOf(dir, 'HEAD~1')).toBe(HOSTILE)
  }, TIMEOUT)

  it('leaves nothing behind in the Git folder', async () => {
    const { dir, shas: [a, b] } = await repoWith(['a', 'b'])
    await edit(dir, [step(b, 'reword', 'B'), step(a)], a)
    expect(existsSync(join(dir, '.git', 'rebase-merge'))).toBe(false)
    expect(await git(dir, 'config', '--local', '--list')).not.toContain('commentchar')
  }, TIMEOUT)
})

it('continues any other rebase without an editor, also when the environment names one', async () => {
  vi.stubEnv('GIT_EDITOR', 'false')
  const { dir, shas: [base] } = await conflictingRepo()
  await git(dir, 'checkout', '-q', '-b', 'topic', base!)
  writeFileSync(join(dir, 'base.txt'), 'topic\n')
  await commitExactly(dir, 'topic\n')
  expect((await rebaseOnto(dir, 'main')).conflicts).toEqual(['base.txt'])
  writeFileSync(join(dir, 'base.txt'), 'both\n')
  await git(dir, 'add', '-A')
  expect(await rebaseContinue(dir)).toEqual({ conflicts: [] })
  expect(await messageOf(dir)).toBe('topic\n')
}, TIMEOUT)
