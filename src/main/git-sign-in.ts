/** Which connected account answers a sign-in question of Git, and as whom. */
import { normalizeHost, type CredentialQuestion } from '@shared/credentials'
import type { ProviderAccount } from '@shared/ipc'
import type { ProviderId } from '@shared/providers'

/**
 * The user name that goes with an account's token when Git signs in over HTTPS. The tokens are the ones pasted in the
 * Accounts dialog: personal access tokens, and for Bitbucket an Atlassian API token.
 *
 * - GitHub and GitLab look at the token only; any user name that is not empty will do:
 *   https://docs.github.com/en/get-started/git-basics/about-remote-repositories
 *   https://docs.gitlab.com/user/profile/personal_access_tokens/
 * - Bitbucket has a fixed name for API tokens. The email that its REST API wants does not work here:
 *   https://support.atlassian.com/bitbucket-cloud/docs/using-api-tokens/
 */
const GIT_USER: Record<ProviderId, (account: ProviderAccount) => string> = {
  github: (account) => account.username,
  gitlab: (account) => account.username,
  bitbucket: () => 'x-bitbucket-api-token-auth'
}

/** Host of an account's repositories over HTTPS, with its port unless that is 443. */
export function accountHost(account: ProviderAccount): string | null {
  try {
    const url = new URL(account.baseUrl ?? `https://${account.host}`)
    return url.protocol === 'https:' ? normalizeHost('https', url.host) : null
  } catch {
    return null
  }
}

/** The accounts whose tokens belong to exactly this host: not to a part of its name, nor to another port. */
export function accountsOnHost<T extends ProviderAccount>(accounts: readonly T[], host: string | null): T[] {
  return host === null ? [] : accounts.filter((account) => accountHost(account) === host)
}

export interface AccountAnswer<T> {
  account: T
  /** What to answer: this user name, or the account's token. */
  answer: { username: string } | 'token'
}

/**
 * The account that answers, or null to ask the user. A question that names a user is answered only by that user's
 * account. With several accounts on a host and no name, the user picks by typing one: guessing could push as the
 * wrong person.
 */
export function accountFor<T extends ProviderAccount>(
  accounts: readonly T[],
  question: Pick<CredentialQuestion, 'kind' | 'protocol' | 'host' | 'username' | 'tokenAllowed'>
): AccountAnswer<T> | null {
  if (!question.tokenAllowed || question.protocol !== 'https') return null
  const here = accountsOnHost(accounts, question.host)
  if (question.kind === 'username') {
    const [only, second] = here
    return only && !second ? { account: only, answer: { username: GIT_USER[only.provider](only) } } : null
  }
  if (question.kind !== 'password' || question.username === null) return null
  const name = question.username.toLowerCase()
  const byName = here.filter((account) => account.username.toLowerCase() === name)
  const matches = byName.length > 0 ? byName : here.filter((account) => GIT_USER[account.provider](account) === question.username)
  return matches.length === 1 ? { account: matches[0]!, answer: 'token' } : null
}
