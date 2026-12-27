import { z } from 'zod'
import type { ProviderAccount, RemoteRepo } from '@shared/ipc'
import { fetchJson, MAX_PAGES, nextLinkOnOrigin } from './http'

const API = 'https://api.github.com'

const UserSchema = z.object({
  id: z.number(),
  login: z.string(),
  name: z.string().nullish(),
  avatar_url: z.string().nullish()
})

const RepoSchema = z.object({
  id: z.number(),
  name: z.string(),
  full_name: z.string(),
  description: z.string().nullish(),
  private: z.boolean(),
  clone_url: z.string(),
  ssh_url: z.string(),
  default_branch: z.string(),
  html_url: z.string()
})

function authHeaders(token: string): Record<string, string> {
  return { Accept: 'application/vnd.github+json', Authorization: `Bearer ${token}` }
}

export async function connectGitHub(token: string): Promise<ProviderAccount> {
  const { data: user } = await fetchJson(`${API}/user`, authHeaders(token), 'GitHub auth failed', UserSchema)
  return {
    id: `github:${user.id}`,
    provider: 'github',
    username: user.login,
    displayName: user.name || user.login,
    avatarUrl: user.avatar_url ?? undefined,
    host: 'github.com'
  }
}

export async function listGitHubRepos(token: string): Promise<RemoteRepo[]> {
  const repos: z.infer<typeof RepoSchema>[] = []
  let url: string | null = `${API}/user/repos?per_page=100&sort=updated`
  for (let page = 0; url && page < MAX_PAGES; page++) {
    const { data, headers } = await fetchJson(url, authHeaders(token), 'GitHub repos failed', z.array(RepoSchema))
    repos.push(...data)
    url = nextLinkOnOrigin(headers.get('link'), API)
  }
  return repos.map((r) => ({
    id: String(r.id),
    name: r.name,
    fullName: r.full_name,
    description: r.description ?? null,
    private: r.private,
    cloneUrlHttps: r.clone_url,
    cloneUrlSsh: r.ssh_url,
    defaultBranch: r.default_branch,
    webUrl: r.html_url
  }))
}
