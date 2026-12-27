import { z } from 'zod'
import type { ProviderAccount, RemoteRepo } from '@shared/ipc'
import { fetchJson, MAX_PAGES, sameOrigin } from './http'

const API = 'https://api.bitbucket.org/2.0'

const UserSchema = z.object({
  uuid: z.string(),
  username: z.string().nullish(),
  nickname: z.string().nullish(),
  display_name: z.string().nullish(),
  links: z.object({ avatar: z.object({ href: z.string().nullish() }).nullish() }).nullish()
})

const RepoSchema = z.object({
  uuid: z.string(),
  name: z.string(),
  full_name: z.string(),
  description: z.string().nullish(),
  is_private: z.boolean(),
  links: z.object({
    clone: z.array(z.object({ name: z.string(), href: z.string() })),
    html: z.object({ href: z.string() })
  }),
  // Null for a repository without commits.
  mainbranch: z.object({ name: z.string() }).nullish()
})

const RepoPageSchema = z.object({ values: z.array(RepoSchema), next: z.string().nullish() })

/**
 * Atlassian API tokens authenticate to the Bitbucket Cloud REST API with HTTP Basic auth: the
 * Atlassian account email as the user name and the API token as the password. (Bitbucket app
 * passwords, which used the Bitbucket username instead, have been retired.)
 */
function basicAuth(email: string, token: string): Record<string, string> {
  return { Authorization: `Basic ${Buffer.from(`${email}:${token}`).toString('base64')}` }
}

export async function connectBitbucket(
  token: string,
  email?: string
): Promise<{ account: ProviderAccount; authUser: string }> {
  if (!email) throw new Error('Bitbucket needs the Atlassian account email that owns the API token.')
  const { data: user } = await fetchJson(
    `${API}/user`,
    basicAuth(email, token),
    'Bitbucket auth failed',
    UserSchema
  )
  const username = user.username || user.nickname || email
  return {
    account: {
      id: `bitbucket:${user.uuid}`,
      provider: 'bitbucket',
      username,
      displayName: user.display_name || username,
      avatarUrl: user.links?.avatar?.href ?? undefined,
      host: 'bitbucket.org'
    },
    authUser: email
  }
}

/** `authUser` must be the same email that was used to connect. */
export async function listBitbucketRepos(authUser: string, token: string): Promise<RemoteRepo[]> {
  const repos: z.infer<typeof RepoSchema>[] = []
  let url: string | null = `${API}/repositories?role=member&pagelen=100`
  for (let page = 0; url && page < MAX_PAGES; page++) {
    const { data: body }: { data: z.infer<typeof RepoPageSchema> } = await fetchJson(
      url,
      basicAuth(authUser, token),
      'Bitbucket repos failed',
      RepoPageSchema
    )
    repos.push(...body.values)
    // The credentials go with every page: follow `next` only on Bitbucket's own API.
    url = body.next && sameOrigin(body.next, API) ? body.next : null
  }
  return repos.map((r) => ({
    id: r.uuid,
    name: r.name,
    fullName: r.full_name,
    description: r.description ?? null,
    private: r.is_private,
    cloneUrlHttps: r.links.clone.find((c) => c.name === 'https')?.href || '',
    cloneUrlSsh: r.links.clone.find((c) => c.name === 'ssh')?.href || '',
    defaultBranch: r.mainbranch?.name || 'main',
    webUrl: r.links.html.href
  }))
}
