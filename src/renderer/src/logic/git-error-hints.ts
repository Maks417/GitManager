/** What an error banner shows: a plain sentence, and Git's own text behind "Details". */
export interface ExplainedError {
  text: string
  /** The full original message; null when `text` already is that message. */
  details: string | null
}

/** Set by the commit form in front of the error of a push that followed the commit. */
const AFTER_COMMIT = /^(Committed, but the push failed): /

const has = (raw: string, ...patterns: RegExp[]): boolean => patterns.some((pattern) => pattern.test(raw))

/** Host of the first http(s) address in the message, without a user name. */
function httpHost(raw: string): string | null {
  return /https?:\/\/(?:[^@/'"\s]*@)?([^/'"\s]+)/i.exec(raw)?.[1] ?? null
}

const sshHost = (raw: string): string | null =>
  /^(?:\S+@)?([\w.-]+): Permission denied \(/m.exec(raw)?.[1] ??
  /ssh: connect to host (\S+)/.exec(raw)?.[1] ??
  /Could not resolve hostname ([^\s:]+)/i.exec(raw)?.[1] ??
  null

/**
 * The plain sentence for a message Git, SSH or curl is known to print, or null. Git runs with LC_ALL=C, so its
 * messages are in English. The patterns ask for the program's own wording, as a hook can print anything.
 */
function hintFor(raw: string): string | null {
  // SSH first: Git ends all of its failures with the same "Could not read from remote repository".
  if (has(raw, /REMOTE HOST IDENTIFICATION HAS CHANGED/)) {
    return "The server's SSH key is not the one this computer saved before. Someone may be posing as the server, or its key was replaced. Check with whoever runs the server before you accept the new key."
  }
  if (has(raw, /^Host key verification failed/m, /^No \S+ host key is known for /m)) {
    return 'This computer does not know the SSH key of this server yet. Connect to it once with ssh in a terminal, check the key and accept it, then try again.'
  }
  if (has(raw, /: Permission denied \([^)]*publickey/)) {
    const host = sshHost(raw) ?? 'The server'
    return `${host} did not accept your SSH key. Check that the key is loaded in your SSH agent and added to your account there, then try again.`
  }

  if (
    has(
      raw,
      /^(?:remote: )?(?:ERROR: )?Repository not found/m,
      /^fatal: repository '.*' (?:not found|does not exist)/m,
      /^fatal: '.*' does not appear to be a git repository/m,
      /requested URL returned error: 404/,
      /The project you were looking for could not be found/
    )
  ) {
    return 'The remote repository was not found. Check its address, and that your account has access to it.'
  }
  if (
    has(
      raw,
      /^(?:fatal|remote): .*Authentication failed/m,
      /requested URL returned error: 401/,
      /could not read (?:Username|Password) for /,
      /terminal prompts disabled/
    )
  ) {
    return `Git could not sign in to ${httpHost(raw) ?? 'the server'}. Check the user name and the password or access token Git has saved for it, then try again.`
  }
  if (has(raw, /requested URL returned error: 403/, /^(?:remote: |ERROR: )+Permission to \S+ denied to /m)) {
    return `${httpHost(raw) ?? 'The server'} refused access. The account Git signs in with may not have permission for this repository.`
  }

  if (has(raw, /SSL certificate problem/, /server certificate verification failed/)) {
    return `The security certificate of ${httpHost(raw) ?? 'the server'} could not be checked. A company proxy or an outdated certificate can cause this.`
  }
  const serverError = /requested URL returned error: (5\d\d)/.exec(raw)?.[1]
  if (serverError) {
    return `${httpHost(raw) ?? 'The server'} has a problem right now (error ${serverError}). Try again later.`
  }
  if (
    has(
      raw,
      /^ssh: Could not resolve hostname /m,
      /^ssh: connect to host \S+ port \d+: /m,
      /^fatal: unable to access '/m,
      /^fatal: unable to look up /m,
      /^fatal: unable to connect to /m
    )
  ) {
    return `Could not reach ${sshHost(raw) ?? httpHost(raw) ?? 'the server'}. Check your internet connection, VPN or proxy and the address of the remote, then try again.`
  }

  if (has(raw, /failed to push some refs/) && has(raw, /\((?:non-fast-forward|fetch first)\)/, /Updates were rejected because/)) {
    return "The remote has commits that yours doesn't, so the push was rejected. Pull first, then push again."
  }
  if (has(raw, /has no upstream branch/, /There is no tracking information for the current branch/, /^fatal: no upstream configured for branch /m)) {
    return 'This branch is not linked to a branch on a remote yet. Publish it first with Sync → Publish branch.'
  }

  if (has(raw, /^fatal: The upstream branch of your current branch does not match$/m)) {
    return 'This branch and the branch it tracks on the remote have different names, so Git does not know which name to push to. Choose the destination with Sync → Push to.'
  }

  // Printed by the shell that runs the filter, or by the hooks Git LFS installs.
  if (has(raw, /\bgit-lfs: (?:command )?not found$/m, /'?git-lfs'? was not found on your path/, /^git: 'lfs' is not a git command/m)) {
    return 'This repository uses Git LFS, which is not installed on this computer. Install it from https://git-lfs.com, then try again.'
  }

  const lock = /Unable to create '(.+\.lock)': File exists/.exec(raw)?.[1]
  if (lock) {
    return `Another Git process is working in this repository. Wait for it to finish, then try again. If no Git is running, an earlier one was cut off: delete ${lock}.`
  }
  if (has(raw, /untracked working tree files would be (?:overwritten|removed) by /)) {
    return 'Git stopped because it would overwrite files that are not in Git yet. Move, rename or commit them, then try again.'
  }
  if (
    has(
      raw,
      /^error: Your local changes (?:to the following files )?would be overwritten by /im,
      /^error: cannot (?:rebase|pull with rebase): You have unstaged changes/m,
      /^error: cannot (?:rebase|pull with rebase): Your index contains uncommitted changes/m
    )
  ) {
    return 'Git stopped because it would overwrite changes you have not committed. Commit or stash them, then try again.'
  }
  return null
}

/** The message as it is, or a plain sentence with the message as its details when Git's error is a known one. */
export function explainError(message: string): ExplainedError {
  const hint = hintFor(message.replace(AFTER_COMMIT, ''))
  if (!hint) return { text: message, details: null }
  const lead = AFTER_COMMIT.exec(message)?.[1]
  return { text: lead ? `${lead}. ${hint}` : hint, details: message }
}
