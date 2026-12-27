import type { CredentialPrompt } from '@shared/ipc'

/** What the sign-in dialog says about a question of Git or SSH. */
export interface CredentialPromptText {
  title: string
  /** Label of the field; null for a question that is answered with yes or no. */
  label: string | null
  /** Shown as dots until the user asks to see it. */
  secret: boolean
  /** What the operation is doing, such as "Fetch". */
  operation: string
  /** Things to know before answering. */
  warnings: string[]
  hint: string | null
  /** Git's or SSH's own words, where the title does not say it all. */
  quote: string | null
}

const OPERATIONS: Record<CredentialPrompt['operation'], string> = { fetch: 'Fetch', pull: 'Pull', push: 'Push', clone: 'Clone' }

function titleFor({ kind, host }: CredentialPrompt): string {
  switch (kind) {
    case 'username':
      return host ? `User name for ${host}` : 'Git asks for a user name'
    case 'password':
      return host ? `Password or token for ${host}` : 'Git asks for a password or token'
    case 'passphrase':
      return 'Passphrase of an SSH key'
    case 'ssh-password':
      return `SSH password for ${host ?? 'the server'}`
    case 'host-key':
      return host ? `Trust the SSH server ${host}?` : 'Trust this SSH server?'
    case 'other':
      return 'SSH asks for an answer'
  }
}

const LABELS: Record<CredentialPrompt['kind'], string | null> = {
  username: 'User name',
  password: 'Password or token',
  passphrase: 'Passphrase',
  'ssh-password': 'Password',
  'host-key': null,
  other: 'Answer'
}

function warningsFor(prompt: CredentialPrompt): string[] {
  const { kind, host } = prompt
  const warnings: string[] = []
  if (prompt.rejected === 'token') warnings.push(`${host ?? 'The server'} did not accept the token of your connected account. Sign in another way, or reconnect the account in File → Accounts.`)
  if (prompt.rejected === 'answer') warnings.push('That was not accepted. Try again.')
  if (prompt.tokenWithheld) {
    warnings.push(`The token of your connected account was not used: Git's settings turn certificate checks off for ${host ?? 'this host'}, or this repository changes them.`)
  }
  if (!prompt.knownHost) {
    warnings.push(
      host
        ? `${host} is not ${prompt.operation === 'clone' ? 'the address you are cloning from' : 'the address of a remote of this repository'}. Sign in only if you expected this.`
        : 'The address this is for could not be read for certain. Sign in only if you expected this.'
    )
  }
  if (prompt.insecure && (kind === 'username' || kind === 'password')) {
    warnings.push('This address is not encrypted (http). Others on the network can read what you enter.')
  }
  return warnings
}

function hintFor(prompt: CredentialPrompt): string | null {
  switch (prompt.kind) {
    case 'username':
      return prompt.accounts.length > 1 && !prompt.rejected && !prompt.tokenWithheld
        ? `Connected accounts here: ${prompt.accounts.join(', ')}. Enter one of these names to use its token.`
        : null
    case 'password':
      return 'Many hosts want an access token here instead of the account password. Git Manager does not keep it; a credential helper of Git may.'
    case 'passphrase':
      return 'Git Manager does not keep it. Load the key into your SSH agent to be asked less often.'
    case 'ssh-password':
      return 'Git Manager does not keep it.'
    case 'host-key':
      return 'Compare the fingerprint with the one the host publishes. SSH remembers the server once you trust it.'
    case 'other':
      return null
  }
}

export function describeCredentialPrompt(prompt: CredentialPrompt): CredentialPromptText {
  const { kind } = prompt
  return {
    title: titleFor(prompt),
    label: LABELS[kind],
    // An unknown question may ask for a one-time code or a PIN.
    secret: kind !== 'username' && kind !== 'host-key',
    operation: OPERATIONS[prompt.operation],
    warnings: warningsFor(prompt),
    hint: hintFor(prompt),
    quote: kind === 'host-key' || kind === 'other' || !prompt.knownHost ? prompt.text : null
  }
}
