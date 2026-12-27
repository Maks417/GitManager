/**
 * Answers the sign-in questions of Git and SSH: from a connected account's token where the host is exactly that
 * account's, otherwise by asking in the window that started the operation. Questions and answers are never logged.
 */
import { randomUUID } from 'crypto'
import { normalizeHost, type CredentialQuestion, type CredentialReply } from '@shared/credentials'
import { IpcChannels, type CredentialAnswer, type CredentialPrompt, type GitProgress, type ProviderAccount } from '@shared/ipc'
import { getRemotes } from '../git-worker/client'
import type { OperationCredentials } from '../git-worker/credentials/sign-in'
import { accountFor, accountsOnHost } from './git-sign-in'
import { getAccountToken, loadAccounts } from './storage'

/** What the app itself knows about the operation that asks. */
export interface CredentialSubject {
  repoPath: string
  kind: GitProgress['kind']
  /** Looked up when the user has to be asked: the remotes' names and addresses, or the address being cloned. */
  remotes: () => Promise<SubjectRemote[]>
}

interface SubjectRemote {
  name: string
  urls: string[]
}

type Sender = Pick<Electron.WebContents, 'id' | 'isDestroyed' | 'send' | 'once' | 'removeListener'>

interface Sources {
  accounts: () => ProviderAccount[]
  token: (accountId: string) => string | null
}

/** Host of a remote's address, as compared with the host of a question; SSH addresses count without their port. */
export function remoteHost(url: string): string | null {
  const web = /^(https?):\/\/(?:[^/?#]*@)?([^/?#@]+)/i.exec(url)
  if (web) return normalizeHost(web[1]!.toLowerCase(), web[2]!)
  const ssh = /^ssh:\/\/(?:[^/?#]*@)?(\[[^\]]+\]|[^/:?#@]+)/i.exec(url) ?? /^(?:[^/\\:@]+@)?([^/\\:@]{2,}):(?!\/\/)/.exec(url)
  return ssh ? ssh[1]!.toLowerCase() : null
}

/** An address as it may be shown: without a user name and password. */
function withoutUser(url: string): string {
  return url.replace(/^([a-z][a-z0-9+.-]*:\/\/)[^/?#]*@/i, '$1')
}

export function describePrompt(
  id: string,
  subject: Pick<CredentialSubject, 'repoPath' | 'kind'>,
  remotes: readonly SubjectRemote[],
  question: CredentialQuestion,
  accounts: readonly ProviderAccount[]
): CredentialPrompt {
  // SSH names the host only in some questions; nothing is said about the others.
  const here = remotes.filter(({ urls }) => question.host !== null && urls.some((url) => remoteHost(url) === question.host))
  const mine = question.protocol === 'https' ? accountsOnHost(accounts, question.host) : []
  return {
    id,
    kind: question.kind,
    operation: subject.kind,
    repoPath: subject.repoPath,
    remotes: subject.kind === 'clone' ? remotes.flatMap(({ urls }) => urls.map(withoutUser)) : here.map((remote) => remote.name),
    // SSH's own settings can give a server another name, and it checks the server's key itself.
    knownHost: question.protocol === 'ssh' || here.length > 0,
    host: question.host,
    username: question.username,
    keyPath: question.keyPath,
    text: question.text,
    insecure: question.protocol === 'http',
    rejected: question.rejected,
    accounts: mine.map((account) => account.username),
    tokenWithheld: mine.length > 0 && !question.tokenAllowed && question.rejected === null
  }
}

export function createCredentialPrompts({ accounts, token }: Sources) {
  const open = new Map<string, { sender: Sender; settle: (reply: CredentialReply) => void }>()

  const askWindow = async (
    sender: Sender,
    subject: CredentialSubject,
    question: CredentialQuestion,
    signal: AbortSignal
  ): Promise<CredentialReply> => {
    const remotes = await subject.remotes().catch(() => [])
    if (sender.isDestroyed() || signal.aborted) return { from: 'nobody' }
    const id = randomUUID()
    return new Promise((resolve) => {
      const settle = (reply: CredentialReply): void => {
        if (!open.delete(id)) return
        signal.removeEventListener('abort', gone)
        sender.removeListener('destroyed', gone)
        sender.removeListener('render-process-gone', gone)
        sender.removeListener('did-navigate', gone)
        if (reply.from === 'nobody' && !sender.isDestroyed()) sender.send(IpcChannels.git.onCredentialDone, id)
        resolve(reply)
      }
      // The operation ended, or the page that showed the dialog is no more.
      const gone = (): void => settle({ from: 'nobody' })
      open.set(id, { sender, settle })
      signal.addEventListener('abort', gone, { once: true })
      sender.once('destroyed', gone)
      sender.once('render-process-gone', gone)
      sender.once('did-navigate', gone)
      sender.send(IpcChannels.git.onCredentialPrompt, describePrompt(id, subject, remotes, question, accounts()))
    })
  }

  return {
    /** Who answers for one operation. With `interactive` false only stored tokens do, and no dialog ever opens. */
    forOperation(sender: Sender, subject: CredentialSubject, interactive = true): OperationCredentials {
      return {
        interactive,
        ask: async (question, signal) => {
          const match = accountFor(accounts(), question)
          if (match) {
            const value = match.answer === 'token' ? token(match.account.id) : match.answer.username
            if (value) return { from: 'account', value }
          }
          return question.interactive && interactive ? askWindow(sender, subject, question, signal) : { from: 'nobody' }
        }
      }
    },
    /** The window's answer. One for a prompt that is over, or that another window was asked, is dropped. */
    answer(sender: Pick<Sender, 'id'>, { id, answer }: CredentialAnswer): void {
      const prompt = open.get(id)
      if (prompt?.sender.id !== sender.id) return
      prompt.settle(answer === null ? { from: 'cancelled' } : { from: 'user', value: answer })
    }
  }
}

export const credentialPrompts = createCredentialPrompts({ accounts: loadAccounts, token: getAccountToken })

/** The remotes of a repository as they are now. A read, so it does not wait for the operation that asks. */
export const remotesOf = (repoPath: string): CredentialSubject['remotes'] => async () =>
  (await getRemotes(repoPath)).map(({ name, fetchUrl, pushUrl }) => ({ name, urls: [fetchUrl, pushUrl] }))
