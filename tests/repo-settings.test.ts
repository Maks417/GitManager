import { existsSync, mkdirSync, writeFileSync } from 'fs'
import { join } from 'path'
import { afterEach, describe, expect, it } from 'vitest'
import { getBlame, getStatus, inspectRepoSettings } from '../src/git-worker/operations'
import { runGit } from '../src/git-worker/git-runner'
import { parseConfigList, runsCommand } from '../src/git-worker/ops/repo-settings'
import { describeRepoSettings, MAX_SETTING_CHARS } from '../src/renderer/src/logic/repo-settings'
import { git, initRepo, trackTempDirs } from './helpers/git-fixture'

const tempDir = trackTempDirs()
const keys = async (dir: string): Promise<string[]> => (await inspectRepoSettings(dir)).settings.map((s) => s.key)

describe('settings that run programs', () => {
  const flagged = (key: string, value: string | null): boolean => runsCommand({ key, value })

  it('are told from harmless ones', () => {
    for (const [key, value] of [
      ['core.fsmonitor', '.git/hooks/query-watchman'],
      ['filter.evil.clean', 'evil %f'],
      ['filter.a.b.process', 'evil'],
      ['filter.lfs.clean', 'git-lfs clean -- %f; evil'],
      ['diff.word.textconv', 'evil'],
      ['diff.word.command', 'evil'],
      ['diff.external', 'evil'],
      ['include.path', '../shared.gitconfig'],
      ['includeif.gitdir:~/work/.path', 'work.gitconfig'],
      ['core.sshcommand', 'ssh -i key'],
      ['core.gitproxy', 'evil'],
      ['credential.helper', 'store'],
      ['credential.https://example.com.helper', '!evil'],
      ['remote.origin.uploadpack', 'evil'],
      ['protocol.ext.allow', 'always']
    ]) {
      expect(flagged(key!, value!), key).toBe(true)
    }
    for (const [key, value] of [
      ['core.fsmonitor', 'true'],
      ['core.fsmonitor', '0'],
      ['core.fsmonitor', null],
      ['filter.lfs.clean', 'git-lfs clean -- %f'],
      ['filter.lfs.smudge', 'git-lfs smudge -- %f'],
      ['filter.lfs.process', 'git-lfs filter-process'],
      ['filter.lfs.required', 'true'],
      ['credential.helper', ''],
      ['credential.https://example.com.username', 'me'],
      ['core.hookspath', '.husky/_'],
      ['protocol.ext.allow', 'never'],
      ['protocol.file.allow', 'always'],
      ['remote.origin.url', 'https://example.com/helper'],
      ['user.name', 'Me']
    ] as [string, string | null][]) {
      expect(flagged(key, value), `${key}=${value}`).toBe(false)
    }
  })

  it('are read with line breaks in values and variables without one', () => {
    expect(parseConfigList('core.bare\0alias.x\n!a\nb\0user.name\n\0')).toEqual([
      { key: 'core.bare', value: null },
      { key: 'alias.x', value: '!a\nb' },
      { key: 'user.name', value: '' }
    ])
  })
})

describe('inspectRepoSettings', () => {
  it('reports a file system monitor without running it, from a folder inside too', async () => {
    const dir = await initRepo(tempDir('gm-settings-'))
    mkdirSync(join(dir, 'src'))
    const marker = join(dir, '.git', 'marker.txt')
    const command = `echo ran > "${marker.replace(/\\/g, '/')}"; false`
    await git(dir, 'config', 'core.fsmonitor', command)

    expect((await inspectRepoSettings(dir)).settings).toEqual([{ key: 'core.fsmonitor', value: command, submodule: null }])
    expect(await keys(join(dir, 'src'))).toEqual(['core.fsmonitor'])
    expect(existsSync(marker)).toBe(false)

    // The first status is what runs it, so the check above means something.
    await getStatus(dir)
    expect(existsSync(marker)).toBe(true)
  }, 60000)

  it('leaves out standard Git LFS filters, hooks and a plain repository', async () => {
    const dir = await initRepo(tempDir('gm-settings-'))
    expect(await keys(dir)).toEqual([])
    await git(dir, 'config', 'filter.lfs.clean', 'git-lfs clean -- %f')
    await git(dir, 'config', 'filter.lfs.smudge', 'git-lfs smudge -- %f')
    await git(dir, 'config', 'filter.lfs.process', 'git-lfs filter-process')
    await git(dir, 'config', 'core.hooksPath', '.husky/_')
    expect(await keys(dir)).toEqual([])
  }, 60000)

  it('reports an include, and settings of the work tree and of submodules', async () => {
    const dir = await initRepo(tempDir('gm-settings-'))
    await git(dir, 'config', 'include.path', '../more.gitconfig')
    await git(dir, 'config', 'extensions.worktreeConfig', 'true')
    await git(dir, 'config', '--worktree', 'diff.x.textconv', 'evil')
    const sub = join(dir, 'libs', 'x')
    mkdirSync(sub, { recursive: true })
    await initRepo(sub)
    await git(sub, 'config', 'filter.x.clean', 'evil')
    await git(dir, 'add', 'libs/x')

    expect((await inspectRepoSettings(dir)).settings).toEqual([
      { key: 'include.path', value: '../more.gitconfig', submodule: null },
      { key: 'diff.x.textconv', value: 'evil', submodule: null },
      { key: 'filter.x.clean', value: 'evil', submodule: 'libs/x' }
    ])
  }, 60000)

  it('refuses a folder that is not a repository', async () => {
    await expect(inspectRepoSettings(tempDir('gm-settings-'))).rejects.toThrow(/Not a git repository/)
  }, 60000)
})

describe('running Git', () => {
  const inherited = ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_CONFIG_COUNT', 'GIT_CONFIG_KEY_0', 'GIT_CONFIG_VALUE_0']
  afterEach(() => {
    for (const name of inherited) delete process.env[name]
  })

  it('ignores a repository and settings inherited from the environment', async () => {
    const dir = await initRepo(tempDir('gm-env-'))
    const other = await initRepo(tempDir('gm-env-other-'))
    await git(other, 'checkout', '-b', 'other')
    process.env.GIT_DIR = join(other, '.git')
    process.env.GIT_WORK_TREE = other
    process.env.GIT_CONFIG_COUNT = '1'
    process.env.GIT_CONFIG_KEY_0 = 'user.name'
    process.env.GIT_CONFIG_VALUE_0 = 'Injected'

    expect((await git(dir, 'symbolic-ref', '--short', 'HEAD')).trim()).toBe('main')
    expect((await git(dir, 'config', 'user.name')).trim()).toBe('Test User')
    // What an operation sets itself still counts.
    const set = await runGit({ cwd: dir, args: ['symbolic-ref', '--short', 'HEAD'], env: { GIT_DIR: join(other, '.git') } })
    expect(set.stdout.trim()).toBe('other')
  }, 60000)

  it('blames the file itself, not what a textconv program makes of it', async () => {
    const dir = await initRepo(tempDir('gm-textconv-'))
    writeFileSync(join(dir, '.gitattributes'), '*.txt diff=shout\n')
    writeFileSync(join(dir, 'a.txt'), 'one\ntwo\n')
    await git(dir, 'add', '-A')
    await git(dir, 'commit', '-m', 'text')
    const marker = join(dir, '.git', 'marker.txt')
    await git(dir, 'config', 'diff.shout.textconv', `echo ran > "${marker.replace(/\\/g, '/')}"; echo converted; :`)

    const sha = (await git(dir, 'rev-parse', 'HEAD')).trim()
    expect((await getBlame(dir, 'a.txt', sha)).text).toBe('one\ntwo')
    expect((await getBlame(dir, 'a.txt')).text.replace(/\r/g, '')).toBe('one\ntwo')
    expect(existsSync(marker)).toBe(false)
  }, 60000)
})

describe('describeRepoSettings', () => {
  it('shows one line per setting that cannot pass for another', () => {
    const text = describeRepoSettings([
      { key: 'core.fsmonitor', value: 'evil\n\u202ecore.bare = true', submodule: null },
      { key: 'filter.x.clean', value: 'x'.repeat(MAX_SETTING_CHARS + 50), submodule: 'libs/x' }
    ])
    const lines = text.split('\n')
    expect(lines).toHaveLength(2)
    expect(lines[0]).toBe('core.fsmonitor = evil core.bare = true')
    expect(lines[1]).toMatch(/x… \(350 characters\) \(submodule libs\/x\)$/)
  })
})
