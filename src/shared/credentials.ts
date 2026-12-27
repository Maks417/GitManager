/** Questions Git and SSH ask while they talk to a remote, on their way from the Git worker to whoever answers. */

export type CredentialKind =
  | 'username'
  | 'password'
  /** Passphrase of an SSH key file. */
  | 'passphrase'
  /** Password of an account on an SSH server. */
  | 'ssh-password'
  /** Whether to trust an SSH server seen for the first time. */
  | 'host-key'
  /** Anything else SSH asks: a one-time code, a PIN. */
  | 'other'

export interface CredentialQuestion {
  kind: CredentialKind
  /** `https` and `http` for Git's own questions, `ssh` for SSH's. Null when the address could not be read for certain. */
  protocol: 'https' | 'http' | 'ssh' | null
  /** Host the answer goes to, in lower case, with its port unless that is the usual one. */
  host: string | null
  /** The user name the question is about, when it names one. */
  username: string | null
  /** For `passphrase`: the key file. */
  keyPath: string | null
  /** The question as asked, made harmless to show: no control characters, cut to a sane length. */
  text: string
  /**
   * What happened to the previous answer for this in the same operation: the connected account's token, or what the
   * user typed, was not accepted.
   */
  rejected: 'token' | 'answer' | null
  /** Whether the token of a connected account may answer this. Main still checks the host. */
  tokenAllowed: boolean
  /** False for work nobody started by hand: only a stored token may answer, the user is never asked. */
  interactive: boolean
}

export type CredentialReply =
  | { from: 'user' | 'account'; value: string }
  /** The user pressed Cancel. */
  | { from: 'cancelled' }
  /** Nobody can answer: no window, or `interactive` is false. */
  | { from: 'nobody' }

/** Answers a question. `signal` aborts once the answer is no longer needed. */
export type CredentialResponder = (question: CredentialQuestion, signal: AbortSignal) => Promise<CredentialReply>

export const SIGN_IN_CANCELLED = 'Sign-in was cancelled.'

/** The error of a non-interactive operation that would have had to ask, and of one with no window left to ask in. */
export const SIGN_IN_NEEDED = 'This needs a sign-in, and nobody could be asked for it.'

/** Longer answers are refused; no password or token comes near it. */
export const MAX_ANSWER_CHARS = 8192

const USUAL_PORTS: Record<string, string> = { https: '443', http: '80' }

/** A host as compared here: lower case, without the port that goes without saying. */
export function normalizeHost(protocol: string, host: string): string {
  const lower = host.toLowerCase()
  const usual = USUAL_PORTS[protocol]
  return usual && lower.endsWith(`:${usual}`) ? lower.slice(0, -usual.length - 1) : lower
}
