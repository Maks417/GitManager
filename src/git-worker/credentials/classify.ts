import { normalizeHost, type CredentialQuestion } from '@shared/credentials'

/** Who asked. Only Git's own questions name the host by themselves; an SSH server can word its questions freely. */
export type AskpassSource = 'git' | 'ssh'

export type ClassifiedPrompt = Pick<
  CredentialQuestion,
  'kind' | 'protocol' | 'host' | 'username' | 'keyPath' | 'text'
>

const MAX_TEXT_CHARS = 1000

/** Control characters except the line break, and characters that are invisible or turn the direction of text around. */
const UNSAFE_TEXT = /[^\P{C}\n]|[\u2028\u2029]/gu

/** Text from Git, SSH or a server, made safe to show as plain text: no escapes, no text direction tricks, cut short. */
export function plainPromptText(raw: string): string {
  const clean = raw.replace(/\r\n?/g, '\n').replace(UNSAFE_TEXT, ' ').trim()
  return clean.length > MAX_TEXT_CHARS ? `${clean.slice(0, MAX_TEXT_CHARS)}…` : clean
}

/**
 * The address in `Password for 'https://alice@example.com': `. Git builds it from the parts of the URL it is talking
 * to, some versions without escaping them, so a made-up user name or path could make another host look like the one
 * asked for. Only an address that can be read in one way counts: at most one `@`, and nothing after the host.
 */
const GIT_ADDRESS =
  /^(https?):\/\/(?:([A-Za-z0-9._~%+-]*)@)?([A-Za-z0-9.-]+(?::\d{1,5})?|\[[0-9A-Fa-f:.]+\](?::\d{1,5})?)$/

function decodeUser(user: string | undefined): string | null {
  if (!user) return null
  try {
    return decodeURIComponent(user)
  } catch {
    return user
  }
}

type WithoutText = Omit<ClassifiedPrompt, 'text'>

function classifyGit(raw: string): WithoutText {
  const asked = /^(Username|Password)(?: for '([\s\S]*)')?: ?$/.exec(raw)
  if (!asked) return { kind: 'other', protocol: null, host: null, username: null, keyPath: null }
  const address = GIT_ADDRESS.exec(asked[2] ?? '')
  const protocol = (address?.[1] as 'https' | 'http' | undefined) ?? null
  return {
    kind: asked[1] === 'Username' ? 'username' : 'password',
    protocol,
    host: protocol && address ? normalizeHost(protocol, address[3]!) : null,
    username: decodeUser(address?.[2]),
    keyPath: null
  }
}

function classifySsh(raw: string): WithoutText {
  const ssh = { protocol: 'ssh' as const, host: null, username: null, keyPath: null }
  if (/Are you sure you want to continue connecting/.test(raw) || /^Please type 'yes'/.test(raw)) {
    return { ...ssh, kind: 'host-key', host: /authenticity of host '([^'\s]+)/.exec(raw)?.[1] ?? null }
  }
  const key = /^Enter passphrase for (?:key )?(['"]?)(.+)\1: ?$/.exec(raw)
  if (key) return { ...ssh, kind: 'passphrase', keyPath: plainPromptText(key[2]!) }
  // Newer versions put `(user@host) ` in front.
  const password = /^(?:\([^()\s]+\) )?([^\s@']+)@([^\s@']+)'s password: ?$/.exec(raw)
  if (password) return { ...ssh, kind: 'ssh-password', username: password[1]!, host: password[2]!.toLowerCase() }
  return { ...ssh, kind: 'other' }
}

/** What a question is about. Git and SSH run with LC_ALL=C, so they ask in English. */
export function classifyPrompt(source: AskpassSource, raw: string): ClassifiedPrompt {
  return { ...(source === 'git' ? classifyGit(raw) : classifySsh(raw)), text: plainPromptText(raw) }
}
