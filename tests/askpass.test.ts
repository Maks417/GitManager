import { execFile, execFileSync } from 'child_process'
import { chmodSync, existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'fs'
import { connect } from 'net'
import { tmpdir } from 'os'
import { join, resolve } from 'path'
import { afterEach, describe, expect, it } from 'vitest'
import { openAskpassChannel, parseRequest, type AskpassChannel, type AskpassRequest } from '../src/git-worker/credentials/channel'
import { classifyPrompt, plainPromptText } from '../src/git-worker/credentials/classify'
import { askpassScript, CHANNEL_VAR, installAskpassScripts, SECRET_VAR } from '../src/git-worker/credentials/scripts'
import { askpassEnv, refusedHosts } from '../src/git-worker/credentials/sign-in'
import { isTlsTrusted, parseScopedConfig } from '../src/git-worker/credentials/tls-trust'
import { resolveGitBinary } from '../src/git-worker/git-runner'
import { trackTempDirs } from './helpers/git-fixture'

const windows = process.platform === 'win32'
const tempDir = trackTempDirs()

describe('what Git and SSH ask', () => {
  it('reads the host and user from the questions of Git', () => {
    expect(classifyPrompt('git', "Username for 'https://GitHub.com': ")).toMatchObject({
      kind: 'username', protocol: 'https', host: 'github.com', username: null
    })
    expect(classifyPrompt('git', "Password for 'https://alice%40example.com@git.example.com:8443': ")).toMatchObject({
      kind: 'password', protocol: 'https', host: 'git.example.com:8443', username: 'alice@example.com'
    })
    expect(classifyPrompt('git', "Password for 'https://a@github.com:443': ").host).toBe('github.com')
    expect(classifyPrompt('git', "Password for 'http://a@github.com': ")).toMatchObject({ protocol: 'http', host: 'github.com' })
  })

  it.each([
    "Password for 'https://github.com/x@evil.example': ",
    "Password for 'https://evil.example/x@github.com': ",
    "Password for 'https://github.com@evil.example@github.com': ",
    "Password for 'https://github.com': 'https://evil.example': ",
    "Password for 'https://evil.example\nhost=github.com': ",
    "Password for 'https://github.com%2f.evil.example': ",
    "Password for 'https://github.com\\.evil.example': ",
    "Password for 'cert:///github.com': "
  ])('names no host when the address can be read in two ways: %j', (prompt) => {
    expect(classifyPrompt('git', prompt)).toMatchObject({ kind: 'password', host: null, protocol: null })
  })

  it('knows the questions of SSH', () => {
    expect(classifyPrompt('ssh', "Enter passphrase for key '/home/a b/.ssh/id_ed25519': ")).toMatchObject({
      kind: 'passphrase', keyPath: '/home/a b/.ssh/id_ed25519'
    })
    expect(classifyPrompt('ssh', 'Enter passphrase for "C:/keys/id": ')).toMatchObject({ kind: 'passphrase', keyPath: 'C:/keys/id' })
    expect(classifyPrompt('ssh', "(git@Example.com) git@Example.com's password: ")).toMatchObject({
      kind: 'ssh-password', host: 'example.com', username: 'git'
    })
    const unknown =
      "The authenticity of host 'example.com (192.0.2.1)' can't be established.\nED25519 key fingerprint is SHA256:abc.\n" +
      'Are you sure you want to continue connecting (yes/no/[fingerprint])? '
    expect(classifyPrompt('ssh', unknown)).toMatchObject({ kind: 'host-key', host: 'example.com' })
    expect(classifyPrompt('ssh', unknown).text).toContain('SHA256:abc')
    expect(classifyPrompt('ssh', "Please type 'yes', 'no' or the fingerprint: ").kind).toBe('host-key')
    expect(classifyPrompt('ssh', '(git@example.com) Verification code: ').kind).toBe('other')
  })

  it('does not take a question of an SSH server for one of Git', () => {
    expect(classifyPrompt('ssh', "Password for 'https://octo@github.com': ")).toMatchObject({ kind: 'other', protocol: 'ssh', host: null })
  })

  it('makes the text harmless to show', () => {
    expect(plainPromptText('a\u001b[31mb\u0000c\u202ed\r\nnext ')).toBe('a [31mb c d\nnext')
    expect(plainPromptText('x'.repeat(5000))).toHaveLength(1001)
  })
})

describe('the request a script sends', () => {
  const secret = 'f'.repeat(64)
  const send = (...fields: string[]): Buffer => Buffer.from(fields.map((field) => `${field}\0`).join(''))

  it('is read once it is complete', () => {
    const data = send(secret, 'git', '/work', 'Password for “x”: ')
    expect(parseRequest(data.subarray(0, -1), secret)).toBeUndefined()
    expect(parseRequest(data, secret)).toEqual({ source: 'git', folder: '/work', prompt: 'Password for “x”: ' })
  })

  it('is refused without the secret, with anything unexpected, or when it is too long', () => {
    expect(parseRequest(send('0'.repeat(64)), secret)).toBeNull()
    expect(parseRequest(send('short'), secret)).toBeNull()
    expect(parseRequest(send(secret, 'other', '/', 'x'), secret)).toBeNull()
    expect(parseRequest(send(secret, 'git', '/', 'x', 'more'), secret)).toBeNull()
    expect(parseRequest(Buffer.alloc(20_000, 'a'), secret)).toBeNull()
  })
})

describe('whether a token is safe on its way', () => {
  const check = (config: string[][], host = 'github.com'): boolean =>
    isTlsTrusted(parseScopedConfig(config.map(([scope, key, value]) => `${scope}\0${key}\n${value}\0`).join('')), host)

  it('needs certificates to be checked, as the user set it up', () => {
    expect(check([['system', 'http.sslcainfo', '/etc/ca.pem'], ['global', 'http.sslverify', 'true']])).toBe(true)
    expect(check([['global', 'http.sslverify', 'false']])).toBe(false)
    expect(check([['global', 'http.https://intranet.example/.sslVerify', 'false']])).toBe(true)
    expect(check([['global', 'http.https://intranet.example/.sslVerify', 'false']], 'intranet.example')).toBe(false)
    expect(check([['global', 'http.https://*.com.sslVerify', '0']])).toBe(false)
  })

  it('does not let the repository choose whom to believe', () => {
    for (const key of ['http.sslVerify', 'http.https://other.example/.sslverify']) expect(check([['local', key, 'no']])).toBe(false)
    expect(check([['local', 'http.sslCAInfo', 'ca.pem']])).toBe(false)
    expect(check([['worktree', 'http.sslcapath', '.']])).toBe(false)
    expect(check([['local', 'http.proxy', 'http://proxy.example'], ['local', 'user.name', 'a.sslverify']])).toBe(true)
  })
})

describe('the environment of Git', () => {
  const paths = { git: '/ask/git', ssh: '/ask/ssh' }

  it('makes Git and SSH ask the app, also with an older SSH and without a display', () => {
    expect(askpassEnv(paths, true, {}, 'linux')).toEqual({
      GIT_ASKPASS: '/ask/git', SSH_ASKPASS: '/ask/ssh', SSH_ASKPASS_REQUIRE: 'force', DISPLAY: ':0'
    })
    expect(askpassEnv(paths, true, { DISPLAY: ':7' }, 'linux').DISPLAY).toBe(':7')
  })

  it("keeps the user's own SSH program, except on Windows and where nobody may be asked", () => {
    const own = { SSH_ASKPASS: '/usr/bin/ksshaskpass' }
    expect(askpassEnv(paths, true, own, 'linux')).toEqual({ GIT_ASKPASS: '/ask/git' })
    expect(askpassEnv(paths, true, own, 'win32').SSH_ASKPASS).toBe('/ask/ssh')
    expect(askpassEnv(paths, false, own, 'linux')).toMatchObject({ SSH_ASKPASS: '/ask/ssh', GCM_INTERACTIVE: 'never' })
  })

  it('finds the hosts that refused in the messages of Git', () => {
    const { unauthorized, forbidden } = refusedHosts(
      "fatal: Authentication failed for 'https://***@Example.com:443/a.git/'\n" +
        "fatal: unable to access 'https://git.example:8443/b.git/': The requested URL returned error: 403\n"
    )
    expect([...unauthorized]).toEqual(['example.com'])
    expect([...forbidden]).toEqual(['git.example:8443'])
  })
})

describe('the askpass scripts', () => {
  it('are written for the system, once', () => {
    expect(askpassScript('win32', 'git')).toContain(`/dev/tcp/127.0.0.1/$${CHANNEL_VAR}`)
    for (const platform of ['darwin', 'linux'] as const) {
      const script = askpassScript(platform, 'ssh')
      expect(script.startsWith('#!/bin/sh\n')).toBe(true)
      expect(script).toContain('mkfifo "$q" "$a"')
      // Only what every POSIX shell knows.
      expect(script).not.toMatch(/\/dev\/tcp|\[\[|pwd -W/)
    }
    const dir = join(tempDir('gm-ask-'), 'with space')
    const first = installAskpassScripts(dir)
    const written = statSync(first.git).mtimeMs
    writeFileSync(first.ssh, 'changed')
    expect(installAskpassScripts(dir)).toEqual(first)
    expect(statSync(first.git).mtimeMs).toBe(written)
    expect(readFileSync(first.ssh, 'utf8')).toBe(askpassScript(process.platform, 'ssh'))
    expect(readdirSync(dir)).toHaveLength(2)
    if (!windows) expect(statSync(first.ssh).mode & 0o777).toBe(0o700)
  })
})

/** Git's own shell on Windows, as Git and its SSH use it to run a script. */
const gitRoot = windows ? resolve(execFileSync(resolveGitBinary(), ['--exec-path'], { encoding: 'utf8' }).trim(), '../../..') : '/'
const shell = join(gitRoot, windows ? 'usr/bin/sh.exe' : 'bin/sh')
const hasShell = existsSync(shell)

describe.skipIf(!hasShell)('a question on its way to the app', () => {
  const channels: AskpassChannel[] = []
  afterEach(() => channels.splice(0).forEach((channel) => channel.close()))

  const open = async (answer: (request: AskpassRequest) => string | null | Promise<string | null>): Promise<AskpassChannel> => {
    const channel = await openAskpassChannel(async (request) => answer(request))
    channels.push(channel)
    return channel
  }
  const run = (
    file: string,
    args: string[],
    env: Record<string, string>,
    cwd = tmpdir()
  ): Promise<{ code: number; stdout: string; ms: number }> =>
    new Promise((done) => {
      const startedAt = Date.now()
      execFile(file, args, { cwd, env: { ...process.env, LC_ALL: 'C', ...env }, timeout: 15_000 }, (err, stdout) =>
        done({ code: err ? Number(err.code ?? -1) : 0, stdout, ms: Date.now() - startedAt })
      )
    })
  const scripts = () => installAskpassScripts(join(tempDir('gm ask '), 'scripts'))

  it('brings back the answer, whatever is in it, several at a time', async () => {
    const seen: AskpassRequest[] = []
    const answer = ' ünser \\n "$HOME" `x` %s\' '
    const channel = await open((request) => {
      seen.push(request)
      return answer
    })
    const { ssh } = scripts()
    const folder = tempDir('gm-asking-')
    const prompt = 'line one\n--two $(x) "ü" (yes/no)? '
    const results = await Promise.all([1, 2, 3].map(() => run(shell, [ssh, prompt], channel.env, folder)))
    for (const result of results) expect(result).toMatchObject({ code: 0, stdout: `${answer}\n` })
    expect(seen).toHaveLength(3)
    expect(seen[0]).toMatchObject({ source: 'ssh', prompt })
    expect(statSync(seen[0]!.folder).ino).toBe(statSync(folder).ino)
  })

  it('fails when the question is cancelled, the secret is wrong, or the app is gone', async () => {
    const channel = await open(() => null)
    const { git } = scripts()
    expect(await run(shell, [git, 'Q'], channel.env)).toMatchObject({ code: 1, stdout: '' })
    let asked = 0
    const strict = await open(() => {
      asked++
      return 'never'
    })
    expect(await run(shell, [git, 'Q'], { ...strict.env, [SECRET_VAR]: 'guess' })).toMatchObject({ code: 1, stdout: '' })
    expect(asked).toBe(0)
    strict.close()
    expect((await run(shell, [git, 'Q'], strict.env)).code).not.toBe(0)
    expect((await run(shell, [git, 'Q'], { [CHANNEL_VAR]: '' })).code).toBe(1)
    // An answer has to be one line.
    const broken = await open(() => 'a\nb')
    expect(await run(shell, [git, 'Q'], broken.env)).toMatchObject({ code: 1, stdout: '' })
  })

  it('ends with the operation, while it still waits for an answer', async () => {
    let closeNow = (): void => undefined
    const channel = await open(() => {
      setTimeout(() => closeNow(), 50)
      return new Promise(() => undefined)
    })
    closeNow = channel.close
    const result = await run(shell, [scripts().git, 'Q'], channel.env)
    expect(result.code).not.toBe(0)
    expect(result.ms).toBeLessThan(10_000)
    if (!windows) expect(existsSync(channel.env[CHANNEL_VAR]!)).toBe(false)
  })

  it('says nothing when SSH only waits for a touch of the security key', async () => {
    const channel = await open(() => 'never')
    expect(await run(shell, [scripts().ssh, 'Confirm user presence'], { ...channel.env, SSH_ASKPASS_PROMPT: 'none' })).toMatchObject({
      code: 0,
      stdout: ''
    })
  })

  it.runIf(windows)('drops connections that do not know the secret', async () => {
    let asked = 0
    const channel = await open(() => {
      asked++
      return 'never'
    })
    const socket = connect(Number(channel.env[CHANNEL_VAR]), '127.0.0.1')
    const got: Buffer[] = []
    socket.on('data', (chunk: Buffer) => got.push(chunk)).on('error', () => undefined)
    socket.write('guess\0git\0/\0Password: \0')
    await new Promise((done) => socket.on('close', done))
    expect(got).toEqual([])
    expect(asked).toBe(0)
  })

  it.skipIf(windows)('is open to this user only', async () => {
    const channel = await open(() => 'x')
    const dir = channel.env[CHANNEL_VAR]!
    expect(statSync(dir).mode & 0o777).toBe(0o700)
    expect(statSync(join(dir, 'requests')).mode & 0o777).toBe(0o600)
  })

  // The real program that asks for passphrases, without any server.
  const keygen = join(gitRoot, `usr/bin/ssh-keygen${windows ? '.exe' : ''}`)
  it.skipIf(!existsSync(keygen))("gives SSH the passphrase of a key, through SSH's own way of asking", async () => {
    const key = join(tempDir('gm key '), 'id_test')
    await run(keygen, ['-q', '-t', 'ed25519', '-N', 'right one', '-C', 'test', '-f', key], {})
    if (!windows) chmodSync(key, 0o600)
    const prompts: string[] = []
    const channel = await open((request) => {
      prompts.push(request.prompt)
      return 'right one'
    })
    const result = await run(keygen, ['-y', '-f', key], { ...channel.env, ...askpassEnv(scripts(), true, {}) })
    expect(result.stdout).toMatch(/^ssh-ed25519 /)
    expect(classifyPrompt('ssh', prompts[0]!)).toMatchObject({ kind: 'passphrase', keyPath: expect.stringContaining('id_test') as string })
  })
})
