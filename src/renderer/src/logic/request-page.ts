import type { BranchInfo, ProviderAccount, RemoteBranchInfo, Repository } from '@shared/ipc'
import { splitUpstream } from './remote-done'

/** The page of a Git host where a pull request for one branch is written. */
export interface RequestPage {
  /** The host's own word for it. */
  noun: 'pull request' | 'merge request'
  url: string
}

interface RemoteAddress {
  /** Over SSH the port says nothing about the web address. */
  ssh: boolean
  /** Lower case, with the port of an http address when it is not the usual one. */
  host: string
  /** Without slashes around it and without `.git`. */
  path: string
}

type Accounts = readonly Pick<ProviderAccount, 'provider' | 'baseUrl'>[]

/** The documented hosts for SSH over port 443 next to the hosts themselves. */
const PUBLIC_HOSTS: Readonly<Record<string, { provider: ProviderAccount['provider']; sshOnly?: true }>> = {
  'github.com': { provider: 'github' },
  'ssh.github.com': { provider: 'github', sshOnly: true },
  'gitlab.com': { provider: 'gitlab' },
  'altssh.gitlab.com': { provider: 'gitlab', sshOnly: true },
  'bitbucket.org': { provider: 'bitbucket' },
  'altssh.bitbucket.org': { provider: 'bitbucket', sshOnly: true }
}

/** What all three hosts allow in the names of owners, groups and repositories. */
const NAME_RE = /^[A-Za-z0-9_.-]+$/

function parseUrl(text: string): URL | null {
  try {
    return new URL(text)
  } catch {
    return null
  }
}

/** An http(s), `ssh://` or `git@host:path` address; null for a local path or any other scheme. */
function parseRemoteAddress(remoteUrl: string): RemoteAddress | null {
  const text = remoteUrl.trim()
  let ssh = true
  let host: string
  let path: string
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) {
    const url = parseUrl(text)
    if (!url || url.search || url.hash) return null
    ssh = url.protocol === 'ssh:'
    if (!ssh && url.protocol !== 'https:' && url.protocol !== 'http:') return null
    host = ssh ? url.hostname : url.host
    path = url.pathname
  } else {
    const scp = /^(?:[^@:/\\\s]+@)?([^@:/\\\s]+):(.+)$/.exec(text)
    if (!scp) return null
    host = scp[1]!
    path = scp[2]!
  }
  path = path.replace(/^\/+|\/+$/g, '').replace(/\.git$/i, '')
  return host && path ? { ssh, host: host.toLowerCase(), path } : null
}

/**
 * The connected self-managed GitLab instance an address belongs to, and the project's path there. Only the exact host
 * of an account counts, never a host that looks like GitLab.
 */
function onOwnGitLab({ ssh, host, path }: RemoteAddress, accounts: Accounts): { base: string; path: string } | null {
  const found = new Map<string, string>()
  for (const account of accounts) {
    const base = account.provider === 'gitlab' && account.baseUrl ? parseUrl(account.baseUrl) : null
    if (!base || base.protocol !== 'https:' || base.username || base.password) continue
    const root = base.pathname.replace(/\/+$/, '')
    if (ssh) {
      // An SSH address leaves out the folder that the web address may have.
      if (base.hostname === host) found.set(base.origin + root, path)
    } else if (base.host === host && `/${path}`.startsWith(`${root}/`)) {
      found.set(base.origin + root, `/${path}`.slice(root.length + 1))
    }
  }
  // Two instances behind one host: nothing says which one is meant.
  const [only] = found
  return found.size === 1 && only ? { base: only[0], path: only[1] } : null
}

/**
 * The page for a new pull request from `branch` in the repository at `remoteUrl`, or null when the host is not a
 * known one. The remote's address is not trusted: only the owner and repository names are taken from it. Scheme and
 * host come from this file or from a connected account, so a user name or token in the address is left out.
 */
export function requestPageUrl(remoteUrl: string, branch: string, accounts: Accounts): RequestPage | null {
  const address = parseRemoteAddress(remoteUrl)
  if (!address || !branch) return null
  const known = Object.hasOwn(PUBLIC_HOSTS, address.host) ? PUBLIC_HOSTS[address.host] : undefined
  const own = known ? null : onOwnGitLab(address, accounts)
  if (known ? known.sshOnly && !address.ssh : !own) return null
  const provider = known?.provider ?? 'gitlab'
  const names = (own?.path ?? address.path).split('/')
  if (names.some((name) => !NAME_RE.test(name) || name === '.' || name === '..')) return null
  // Only GitLab has groups within groups.
  if (provider === 'gitlab' ? names.length < 2 : names.length !== 2) return null
  const project = names.join('/')
  const query = encodeURIComponent(branch)
  switch (provider) {
    case 'github':
      // The slashes of a branch name stay slashes in GitHub's paths.
      return { noun: 'pull request', url: `https://github.com/${project}/pull/new/${query.replaceAll('%2F', '/')}` }
    case 'bitbucket':
      return { noun: 'pull request', url: `https://bitbucket.org/${project}/pull-requests/new?source=${query}` }
    case 'gitlab':
      return {
        noun: 'merge request',
        url: `${own?.base ?? 'https://gitlab.com'}/${project}/-/merge_requests/new?merge_request%5Bsource_branch%5D=${query}`
      }
  }
}

export interface RequestContext {
  remotes: Repository['remotes']
  remoteBranches: readonly RemoteBranchInfo[]
  accounts: Accounts
}

/**
 * The page for a branch on a remote. None for the remote's default branch, where pull requests go to, nor while no
 * other branch of the remote is known (the first push to a new repository): there is nothing to merge into.
 */
export function requestPageFor(
  { remote, branch }: { remote: string; branch: string },
  { remotes, remoteBranches, accounts }: RequestContext
): RequestPage | null {
  const name = `${remote}/${branch}`
  const config = remotes.find((item) => item.name === remote)
  if (!config || remoteBranches.some((item) => item.name === name && item.isDefault)) return null
  if (!remoteBranches.some((item) => item.name.startsWith(`${remote}/`) && item.name !== name)) return null
  return requestPageUrl(config.pushUrl ?? config.url, branch, accounts)
}

/** The page for a local branch, from the upstream it was pushed to; none when that is gone from the remote. */
export function requestPageOf(branch: Pick<BranchInfo, 'upstream'> | null, context: RequestContext): RequestPage | null {
  const upstream = branch?.upstream
  if (!upstream || !context.remoteBranches.some((item) => item.name === upstream)) return null
  const target = splitUpstream(upstream, context.remotes.map((remote) => remote.name))
  return target && requestPageFor(target, context)
}
