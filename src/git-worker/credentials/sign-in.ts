/**
 * Runs a Git command that talks to a remote, and answers what Git or SSH asks meanwhile: from a connected account, or
 * by asking the user. Git's own credential helpers come first; only what they leave open is asked here.
 */
import {
  normalizeHost,
  SIGN_IN_CANCELLED,
  SIGN_IN_NEEDED,
  type CredentialQuestion,
  type CredentialReply,
  type CredentialResponder
} from '@shared/credentials'
import { describeThrown, log } from '@shared/log'
import { GitCancelledError } from '../git-cancelled'
import { IdlePause, type GitRunOptions, type GitRunResult } from '../git-runner'
import { writesClosed } from '../write-tracker'
import { openAskpassChannel, type AskpassChannel, type AskpassRequest } from './channel'
import { classifyPrompt, type AskpassSource } from './classify'
import { installAskpassScripts } from './scripts'
import { tlsTrustedIn } from './tls-trust'

/** How the questions of one operation are answered. */
export interface OperationCredentials {
  /**
   * False: never ask the user, for work nobody started by hand (a background fetch). A connected account's token may
   * still answer; anything else fails with SIGN_IN_NEEDED, and Git Credential Manager is told not to open a window.
   */
  interactive: boolean
  ask: CredentialResponder
}

/** A question left open this long fails the operation: the repository's other changes wait for it. */
const ANSWER_TIMEOUT_MS = 10 * 60_000
const NOT_ANSWERED = 'The sign-in question was not answered in 10 minutes.'
/** How often the user may enter a user name and password for one host in one operation, as SSH does. */
const MAX_TRIES = 3

let scriptDir: string | null = null
let scripts: Record<AskpassSource, string> | null = null

/** Where the askpass scripts are written; set at start. Until then Git runs without anybody to ask. */
export function setAskpassFolder(dir: string): void {
  scriptDir = dir
  scripts = null
}

function askpassScripts(): Record<AskpassSource, string> | null {
  if (scriptDir === null) return null
  scripts ??= installAskpassScripts(scriptDir)
  return scripts
}

/**
 * The variables that make Git and SSH ask the app. An SSH_ASKPASS of the user's own stays on macOS and Linux: programs
 * such as ksshaskpass keep passphrases in the desktop's wallet. On Windows only Git Bash sets one, to a plain window.
 */
export function askpassEnv(
  paths: Record<AskpassSource, string>,
  interactive: boolean,
  inherited: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform
): Record<string, string> {
  const ownSsh = interactive && platform !== 'win32' && Boolean(inherited.SSH_ASKPASS)
  return {
    GIT_ASKPASS: paths.git,
    ...(ownSsh
      ? {}
      : {
          SSH_ASKPASS: paths.ssh,
          SSH_ASKPASS_REQUIRE: 'force',
          // OpenSSH before 8.4 asks this way only when there is a display.
          DISPLAY: inherited.DISPLAY || ':0'
        }),
    ...(interactive ? {} : { GCM_INTERACTIVE: 'never' })
  }
}

/** Hosts the server turned the credentials down for, as Git (with LC_ALL=C) reports them. */
export function refusedHosts(stderr: string): { unauthorized: Set<string>; forbidden: Set<string> } {
  const collect = (pattern: RegExp): Set<string> =>
    new Set(
      [...stderr.matchAll(pattern)].map((match) => normalizeHost(match[1]!.toLowerCase(), match[2]!))
    )
  return {
    unauthorized: collect(/Authentication failed for '(https?):\/\/(?:[^/@'\s]*@)?([^/'\s]+)/gi),
    forbidden: collect(
      /unable to access '(https?):\/\/(?:[^/@'\s]*@)?([^/'\s]+)[^'\n]*': The requested URL returned error: 403/gi
    )
  }
}

type Ended = 'cancelled' | 'late' | 'nobody'

/** One run of the command: what was asked, and how it was answered. */
interface Turn {
  ended: Ended | null
  tokenHosts: Set<string>
  userHosts: Set<string>
  /** SSH's questions so far. It repeats one when the answer was wrong. */
  sshAsked: Set<string>
}

type NetworkRun = (extra: Pick<GitRunOptions, 'env' | 'idlePause'>) => Promise<GitRunResult>

export async function runWithSignIn(
  cwd: string,
  credentials: OperationCredentials | undefined,
  run: NetworkRun
): Promise<GitRunResult> {
  const paths = credentials ? prepareScripts() : null
  if (!credentials || !paths) return run({})

  const rejected = new Map<string, 'token' | 'answer'>()
  const tries = new Map<string, number>()
  for (;;) {
    const turn: Turn = { ended: null, tokenHosts: new Set(), userHosts: new Set(), sshAsked: new Set() }
    const result = await runOnce(cwd, credentials, paths, rejected, turn, run)
    if (result.code === 0) return result
    if (turn.ended === 'cancelled') throw new Error(SIGN_IN_CANCELLED)
    if (turn.ended === 'late') throw new Error(NOT_ANSWERED)
    if (turn.ended === 'nobody') throw new Error(SIGN_IN_NEEDED)

    // Git gives up after one refusal, so asking again means running the command again.
    const refused = refusedHosts(result.stderr)
    let again = false
    for (const host of turn.tokenHosts) {
      if (!refused.unauthorized.has(host) && !refused.forbidden.has(host)) continue
      rejected.set(host, 'token')
      again = true
    }
    for (const host of turn.userHosts) {
      const count = (tries.get(host) ?? 0) + 1
      tries.set(host, count)
      if (!refused.unauthorized.has(host)) continue
      rejected.set(host, 'answer')
      if (count < MAX_TRIES) again = true
      else return result
    }
    if (!again || !credentials.interactive) return result
  }
}

function prepareScripts(): Record<AskpassSource, string> | null {
  try {
    return askpassScripts()
  } catch (err) {
    // Git still works for everything that needs no answer.
    log('error', 'The askpass scripts could not be written', describeThrown(err))
    return null
  }
}

async function runOnce(
  cwd: string,
  credentials: OperationCredentials,
  paths: Record<AskpassSource, string>,
  rejected: ReadonlyMap<string, 'token' | 'answer'>,
  turn: Turn,
  run: NetworkRun
): Promise<GitRunResult> {
  const over = new AbortController()
  const idlePause = new IdlePause()
  // One at a time: a "Cancel" also answers what waits behind it.
  let last: Promise<unknown> = Promise.resolve()
  const handle = (request: AskpassRequest): Promise<string | null> => {
    const next = last.then(() => answer(request))
    last = next.catch(() => undefined)
    return next
  }

  const answer = async (request: AskpassRequest): Promise<string | null> => {
    if (turn.ended || over.signal.aborted) return null
    const prompt = classifyPrompt(request.source, request.prompt)
    const forHost = prompt.kind === 'username' || prompt.kind === 'password' ? prompt.host : null
    const earlier = forHost ? (rejected.get(forHost) ?? null) : null
    const question: CredentialQuestion = {
      ...prompt,
      rejected: earlier ?? (request.source === 'ssh' && turn.sshAsked.has(prompt.text) ? 'answer' : null),
      tokenAllowed:
        forHost !== null &&
        prompt.protocol === 'https' &&
        earlier === null &&
        (await tlsTrustedIn([cwd, request.folder], forHost)),
      interactive: credentials.interactive
    }
    if (request.source === 'ssh') turn.sshAsked.add(prompt.text)

    const reply = await idlePause.while(() => askInTime(credentials.ask, question, over.signal))
    if (reply === 'late') turn.ended = 'late'
    else if (reply.from === 'cancelled' || reply.from === 'nobody') turn.ended = reply.from
    else {
      if (forHost && reply.from === 'account') turn.tokenHosts.add(forHost)
      // The password decides who signed in: a user name may be typed to pick a connected account.
      if (forHost && reply.from === 'user' && prompt.kind === 'password') turn.userHosts.add(forHost)
      return reply.value
    }
    return null
  }

  let channel: AskpassChannel
  try {
    channel = await openAskpassChannel(handle)
  } catch (err) {
    log('error', 'The askpass channel could not be opened', describeThrown(err))
    return run({})
  }
  try {
    // The app may have begun to quit meanwhile, which stops only what already runs.
    if (writesClosed()) throw new GitCancelledError()
    return await run({ env: { ...askpassEnv(paths, credentials.interactive), ...channel.env }, idlePause })
  } finally {
    // Takes down a question still on screen, for example after the operation was cancelled.
    over.abort()
    channel.close()
  }
}

async function askInTime(
  ask: CredentialResponder,
  question: CredentialQuestion,
  over: AbortSignal
): Promise<CredentialReply | 'late'> {
  const expired = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<'late'>((resolve) => {
    timer = setTimeout(() => resolve('late'), ANSWER_TIMEOUT_MS)
  })
  try {
    return await Promise.race([ask(question, AbortSignal.any([over, expired.signal])), late])
  } finally {
    clearTimeout(timer)
    expired.abort()
  }
}
