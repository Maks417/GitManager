/**
 * Runs `git rebase --interactive` without an editor. The todo list and the commit messages are Git objects; two fixed
 * shell commands, given to Git as its editors, put them where Git reads them. No message or path is ever part of a
 * command, and nothing depends on a folder that could be gone by the time a rebase is continued. Shell commands,
 * because the packaged app cannot run as Node (Electron fuses), and Git comes with a shell on Windows too.
 */
import { existsSync } from 'fs'
import { readFile } from 'fs/promises'
import { join } from 'path'
import { type EditPlan } from '@shared/edit-commits'
import { type GitRunResult } from '../git-runner'
import { listConflictFiles } from './merge'
import { getGitDirs, gitOk, resolveHeadSha, runGit } from './shared'

/** In Git's own folder for the rebase, so that it goes with the rebase, however that ends: `<commit> <blob>` lines. */
const MESSAGES_FILE = 'git-manager-messages'
const TODO_VAR = 'GIT_MANAGER_REBASE_TODO'
const MESSAGES_VAR = 'GIT_MANAGER_REBASE_MESSAGES'

/** Git adds the file to edit as the last argument, which the function gets. */
const SEQUENCE_EDITOR = `f() {
  git cat-file blob "$${TODO_VAR}" >"$1" && git cat-file blob "$${MESSAGES_VAR}" >"\${1%/*}/${MESSAGES_FILE}"
}; f`

/**
 * The commit Git is at is the last one in `done`. Its message is written over Git's proposal. Where the plan has none
 * (a commit that is continued after a conflict), the proposal stays, without Git's comment lines.
 */
const MESSAGE_EDITOR = `f() {
  dir=$(git rev-parse --git-path rebase-merge) || return 1
  current=
  while read -r verb sha rest; do [ -n "$sha" ] && current=$sha; done <"$dir/done"
  while read -r sha blob; do
    if [ "$sha" = "$current" ]; then git cat-file blob "$blob" >"$1"; return; fi
  done <"$dir/${MESSAGES_FILE}"
  text=$(git stripspace --strip-comments <"$1") && printf '%s\\n' "$text" >"$1"
}; f`

/**
 * Over the user's settings, for each command of such a rebase. The comment character is one no message has, so that
 * lines starting with `#` (or the user's own character) stay; Git's own comments are taken out by MESSAGE_EDITOR.
 */
const SETTINGS = [
  ['core.commentChar', '\x01'],
  ['commit.cleanup', 'verbatim'],
  ['commit.verbose', 'false'],
  ['i18n.commitEncoding', 'UTF-8'],
  ['rebase.abbreviateCommands', 'false'],
  ['rebase.instructionFormat', '%s'],
  ['rebase.missingCommitsCheck', 'ignore'],
  ['rebase.updateRefs', 'false']
].flatMap(([key, value]) => ['-c', `${key}=${value}`])

const EDITORS = { GIT_EDITOR: MESSAGE_EDITOR, GIT_SEQUENCE_EDITOR: SEQUENCE_EDITOR }

const runPlanned = (repoPath: string, args: string[], env: NodeJS.ProcessEnv = {}): Promise<GitRunResult> =>
  runGit({ cwd: repoPath, args: [...SETTINGS, ...args], env: { ...EDITORS, ...env } })

async function writeBlob(repoPath: string, text: string): Promise<string> {
  const result = await runGit({ cwd: repoPath, args: ['hash-object', '-w', '--stdin'], input: text })
  if (result.code !== 0) throw new Error(result.stderr.trim() || 'Could not prepare the rebase.')
  return result.stdout.trim()
}

/** Squashing a commit with one that undoes it leaves an empty commit, which Git only makes when told to go on. */
const WOULD_BE_EMPTY = /would make\s+it empty/
/** Only from Git before 2.26, which has no `--empty=keep`; continuing leaves the commit out. */
const NOW_EMPTY = /is now empty/

/** Goes on where Git stops only because a commit has no changes, a stop with nothing to decide. */
async function passEmptyCommits(repoPath: string, first: GitRunResult): Promise<GitRunResult> {
  let result = first
  let at = ''
  while (result.code !== 0 && (WOULD_BE_EMPTY.test(result.stderr) || NOW_EMPTY.test(result.stderr))) {
    const done = await readRebaseFile(repoPath, 'done')
    // The same stop again: continuing does not help, so the user gets to see it.
    if (done === null || done === at || (await listConflictFiles(repoPath)).length > 0) break
    at = done
    result = await runPlanned(repoPath, ['rebase', '--continue'])
  }
  return result
}

async function readRebaseFile(repoPath: string, name: string): Promise<string | null> {
  const { gitDir } = await getGitDirs(repoPath)
  return readFile(join(gitDir, 'rebase-merge', name), 'utf8').catch(() => null)
}

/** Whether the rebase in progress was started by `startPlannedRebase`. */
export async function isPlannedRebase(repoPath: string): Promise<boolean> {
  const { gitDir } = await getGitDirs(repoPath)
  return existsSync(join(gitDir, 'rebase-merge', MESSAGES_FILE))
}

/** Rebase the commits after `base` (all of them when null) as planned. The caller has checked that they are linear. */
export async function startPlannedRebase(repoPath: string, base: string | null, plan: EditPlan): Promise<GitRunResult> {
  const lines: string[] = []
  for (const { sha, message } of plan.messages) lines.push(`${sha} ${await writeBlob(repoPath, message)}\n`)
  const env = {
    [TODO_VAR]: await writeBlob(repoPath, plan.todo),
    [MESSAGES_VAR]: await writeBlob(repoPath, lines.join(''))
  }
  const start = (empty: string[]): Promise<GitRunResult> =>
    runPlanned(
      repoPath,
      ['rebase', '--interactive', '--no-autosquash', '--no-rebase-merges', ...empty, base ?? '--root'],
      env
    )
  let result = await start(['--empty=keep'])
  // Git before 2.26.
  if (result.code !== 0 && /unknown option.*empty/.test(result.stderr)) result = await start([])
  return passEmptyCommits(repoPath, result)
}

/**
 * When a hook refuses the message of a `reword`, Git has already made the commit with its old message, and would go
 * on without the new one. Commit it first; the hook is asked again.
 */
async function finishReword(repoPath: string): Promise<void> {
  const [done, messages, amend] = await Promise.all(
    ['done', MESSAGES_FILE, 'amend'].map((name) => readRebaseFile(repoPath, name))
  )
  const [verb, sha] = (done?.trimEnd().split('\n').pop() ?? '').split(' ')
  const blob = messages?.split('\n').find((line) => line.startsWith(`${sha} `))?.split(' ')[1]
  if (verb !== 'reword' || !blob || !amend || amend.trim() !== (await resolveHeadSha(repoPath))) return
  const staged = await runGit({ cwd: repoPath, args: ['diff', '--cached', '--quiet'] })
  if (staged.code !== 0) return
  const text = await gitOk(repoPath, ['cat-file', 'blob', blob])
  const result = await runGit({
    cwd: repoPath,
    args: [...SETTINGS, 'commit', '--amend', '--allow-empty', '-F', '-'],
    input: text
  })
  if (result.code !== 0) throw new Error(result.stderr.trim() || result.stdout.trim() || 'Could not save the new message.')
}

export async function stepPlannedRebase(repoPath: string, step: 'continue' | 'skip'): Promise<GitRunResult> {
  if (step === 'continue') await finishReword(repoPath)
  return passEmptyCommits(repoPath, await runPlanned(repoPath, ['rebase', `--${step}`]))
}
