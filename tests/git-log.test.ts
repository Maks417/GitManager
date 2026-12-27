import { tmpdir } from 'os'
import { afterEach, describe, expect, it } from 'vitest'
import { gitLogLine, type FinishedGit } from '../src/git-worker/git-log'
import { runGit } from '../src/git-worker/git-runner'
import { setLogSink, type LogEntry } from '../src/shared/log'

const run = (part: Partial<FinishedGit>): FinishedGit => ({
  args: ['push'],
  cwd: '/repo',
  code: 0,
  signal: null,
  durationMs: 10,
  stderr: '',
  stopped: null,
  ...part
})
const never = (): boolean => false

describe('gitLogLine', () => {
  it('keeps quick successes and "no" answers out of the normal log', () => {
    expect(gitLogLine(run({}), never).level).toBe('debug')
    expect(gitLogLine(run({ args: ['config', '--get', 'x'], code: 1 }), never).level).toBe('debug')
    // Stopped on purpose after enough output.
    expect(gitLogLine(run({ args: ['log'], code: null, signal: 'SIGTERM' }), never).level).toBe('debug')
  })

  it('logs failures, slow commands and stopped ones', () => {
    expect(gitLogLine(run({ code: 1 }), never)).toMatchObject({ level: 'info', message: 'Git command failed' })
    expect(gitLogLine(run({ durationMs: 2500 }), never)).toMatchObject({ level: 'info', message: 'Git command was slow' })
    expect(gitLogLine(run({ code: 1, stopped: 'git push timed out' }), never).level).toBe('warn')
    expect(gitLogLine(run({ code: 1, stopped: 'Cancelled' }), never).level).toBe('info')
  })

  it('logs a repeated failure of a background read once, and of an action every time', () => {
    const failure = { code: 128, stderr: 'fatal: bad object' }
    expect(gitLogLine(run({ args: ['status'], ...failure }), () => true).level).toBe('debug')
    expect(gitLogLine(run({ args: ['push'], ...failure }), () => true).level).toBe('info')
  })

  it('drops the standard options, redacts, and caps what it shows', () => {
    const { details } = gitLogLine(
      run({
        args: ['-c', 'core.quotePath=false', 'commit', '-m', 'plan', ...Array.from({ length: 50 }, () => 'f')],
        code: 1,
        stderr: `https://u:p@h/ ${'e'.repeat(5000)}`
      }),
      never
    )
    const args = details.args as string[]
    expect(args.slice(0, 3)).toEqual(['commit', '-m', '<message, 4 characters>'])
    expect(args.at(-1)).toBe('… 23 more')
    expect(details.stderr).toHaveLength(2000)
    expect(details.stderr).toContain('https://***@h/')
  })
})

describe('git runner', () => {
  afterEach(() => setLogSink('main', null))

  it('reports a failed command with its error text', async () => {
    const entries: LogEntry[] = []
    setLogSink('worker', (entry) => entries.push(entry))
    await runGit({ cwd: tmpdir(), args: ['--version'] })
    const result = await runGit({ cwd: tmpdir(), args: ['no-such-command'] })
    expect(result.code).not.toBe(0)
    expect(entries).toHaveLength(1)
    expect(entries[0]).toMatchObject({
      source: 'worker',
      message: 'Git command failed',
      details: { args: ['no-such-command'], code: result.code, repo: tmpdir() }
    })
    expect(entries[0]!.details?.stderr).toContain('no-such-command')
  })
})
