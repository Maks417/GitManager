/** Whether HTTPS to a host is protected, so that a stored token can only reach that host. */
import { runGit } from '../git-runner'

export interface ScopedSetting {
  /** `system`, `global`, `local`, `worktree`, `command`. */
  scope: string
  key: string
  /** Null for a variable without a value, which Git reads as true. */
  value: string | null
}

/** Reads `git config --show-scope --list -z`: `<scope>\0<key>\n<value>\0`. */
export function parseScopedConfig(out: string): ScopedSetting[] {
  const parts = out.split('\0')
  const settings: ScopedSetting[] = []
  for (let i = 0; i + 1 < parts.length; i += 2) {
    const record = parts[i + 1]!
    const newline = record.indexOf('\n')
    settings.push({
      scope: parts[i]!,
      key: newline < 0 ? record : record.slice(0, newline),
      value: newline < 0 ? null : record.slice(newline + 1)
    })
  }
  return settings
}

/** Settings that decide which servers are believed. In a repository they may come from someone else. */
const TRUST_SETTINGS = new Set(['sslverify', 'sslcainfo', 'sslcapath', 'schannelusesslcainfo'])

const isOff = (value: string | null): boolean => value !== null && /^(|false|no|off|0+)$/i.test(value.trim())

/** Whether the URL in `http.<url>.…` can be about `host`. Unreadable ones and wildcards count as a yes. */
function mayConcern(url: string, host: string): boolean {
  try {
    const parsed = new URL(url)
    return parsed.host.includes('*') || parsed.host.toLowerCase() === host
  } catch {
    return true
  }
}

/**
 * False when certificates are not checked for `host`, or when the repository itself says which ones to believe: with
 * a proxy of its own (`http.proxy`) or a wrong address, such a repository could then pose as the host.
 */
export function isTlsTrusted(settings: readonly ScopedSetting[], host: string): boolean {
  return !settings.some(({ scope, key, value }) => {
    const first = key.indexOf('.')
    const last = key.lastIndexOf('.')
    const variable = key.slice(last + 1).toLowerCase()
    if (key.slice(0, first).toLowerCase() !== 'http' || !TRUST_SETTINGS.has(variable)) return false
    const own = scope !== 'system' && scope !== 'global'
    if (own) return variable !== 'sslverify' || isOff(value)
    return variable === 'sslverify' && isOff(value) && (first === last || mayConcern(key.slice(first + 1, last), host))
  })
}

/** Reads the settings that apply in each of `folders`. Anything that cannot be read counts as not trusted. */
export async function tlsTrustedIn(folders: readonly string[], host: string): Promise<boolean> {
  if (process.env.GIT_SSL_NO_VERIFY !== undefined) return false
  for (const cwd of new Set(folders)) {
    try {
      // `--show-scope` needs Git 2.26.
      const result = await runGit({ cwd, args: ['config', '--show-scope', '--list', '-z'], timeoutMs: 10_000 })
      if (result.code !== 0 || !isTlsTrusted(parseScopedConfig(result.stdout), host)) return false
    } catch {
      return false
    }
  }
  return true
}
