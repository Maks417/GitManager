/** Takes credentials and commit messages out of what goes into the log file. */

const HIDDEN = '***'

const TEXT_RULES: [RegExp, string][] = [
  // `user:password@`, `token@` and `user@` in any URL. A raw `@` in a password belongs to the part before the last one.
  [/\b([a-z][a-z0-9+.-]*:\/\/)[^/\s?#"'<>]*@/gi, `$1${HIDDEN}@`],
  [/([?&](?:access_token|private_token|oauth_token|token|password|client_secret)=)[^&\s#"']+/gi, `$1${HIDDEN}`],
  // `-c http.extraHeader=…` and `-c http.<url>.extraheader=…`: the whole value is a header.
  [/\b(http\.(?:\S*\.)?extraheader\s*=\s*)[^\r\n]*/gi, `$1${HIDDEN}`],
  [/\b((?:proxy-)?authorization|private-token|job-token)(\s*:\s*)[^\r\n]*/gi, `$1$2${HIDDEN}`],
  [/\b(bearer\s+)[^\s"',;]+/gi, `$1${HIDDEN}`],
  // GitHub, GitLab, Bitbucket and Atlassian tokens.
  [/(github_pat_|gh[pousr]_)[A-Za-z0-9_]+/g, `$1${HIDDEN}`],
  [/\b(gl(?:pat|oas|dt|rt|cbt|ptt|ft|imt|agent|soat|ffct)-)[A-Za-z0-9_.=-]+/g, `$1${HIDDEN}`],
  [/\b(bbp_|ATATT|ATCTT|ATBB)[A-Za-z0-9_=-]{6,}/g, `$1${HIDDEN}`]
]

export function redactText(text: string): string {
  return TEXT_RULES.reduce((result, [pattern, replacement]) => result.replace(pattern, replacement), text)
}

/** Commands where `-m` is not a message: a rename, a parent number, a merge mode or a diff option. */
const NO_MESSAGE_COMMANDS = new Set([
  'branch',
  'checkout',
  'cherry-pick',
  'diff',
  'diff-files',
  'diff-index',
  'diff-tree',
  'log',
  'read-tree',
  'restore',
  'rev-list',
  'revert',
  'show',
  'switch'
])

/** Options before the command that take the next argument as their value. */
const GLOBAL_OPTIONS_WITH_VALUE = new Set(['-c', '-C', '--git-dir', '--work-tree', '--namespace', '--config-env'])

/** Index of the Git command (`commit` in `-c a=b commit -m x`), or -1. */
export function gitCommandIndex(args: readonly string[]): number {
  for (let i = 0; i < args.length; i++) {
    if (GLOBAL_OPTIONS_WITH_VALUE.has(args[i]!)) i++
    else if (!args[i]!.startsWith('-')) return i
  }
  return -1
}

const messageMarker = (message: string): string => `<message, ${message.length} characters>`

/** Git's arguments as they may be logged. Messages keep only their length. */
export function redactGitArgs(args: readonly string[]): string[] {
  const commandIndex = gitCommandIndex(args)
  const takesMessage = commandIndex >= 0 && !NO_MESSAGE_COMMANDS.has(args[commandIndex]!)
  const result: string[] = []
  let onlyPaths = false
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!
    const next = args[i + 1]
    if (arg === '--') onlyPaths = true
    if (!onlyPaths && takesMessage && i > commandIndex) {
      // `-m x`, `-am x`, `--message x`
      if (next !== undefined && /^(-[a-zA-Z]*m|--message)$/.test(arg)) {
        result.push(arg, messageMarker(next))
        i++
        continue
      }
      // `--message=x`, `-mx`
      const joined = /^(--message=|-m)([\s\S]+)$/.exec(arg)
      if (joined) {
        result.push(`${joined[1]}${messageMarker(joined[2]!)}`)
        continue
      }
    }
    // `git config http.extraHeader <value>`
    if (next !== undefined && /^http\.(\S*\.)?extraheader$/i.test(arg)) {
      result.push(redactText(arg), HIDDEN)
      i++
      continue
    }
    result.push(redactText(arg))
  }
  return result
}

/** Redact every string inside `value`, so details never carry a credential into the log. */
export function redactValue(value: unknown): unknown {
  if (typeof value === 'string') return redactText(value)
  if (Array.isArray(value)) return value.map(redactValue)
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, redactValue(item)]))
  }
  return value
}
