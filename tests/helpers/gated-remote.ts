import { existsSync, writeFileSync } from 'fs'
import { join } from 'path'
import { git, initRepo } from './git-fixture'

export interface GatedRemote {
  /** Whether a fetch has reached the remote and waits there. */
  waiting: () => boolean
  /** Lets it, and every later one, go on. */
  open: () => void
  /** The commit on the remote's `main` that `repo` does not have yet. */
  newSha: string
}

/**
 * Gives `repo` an `origin` on this disk with one commit more than it has. A fetch from it waits in the remote's
 * upload-pack until the test opens the gate, so "during a fetch" lasts as long as the test needs.
 */
export async function gatedRemote(repo: string, folder: (name: string) => string): Promise<GatedRemote> {
  const dir = folder('gm-gate-')
  const bare = folder('gm-origin-')
  const other = await initRepo(folder('gm-colleague-'), { initialCommit: false })
  await git(bare, 'init', '--bare', '-b', 'main')
  await git(repo, 'remote', 'add', 'origin', bare)
  await git(repo, 'push', '-u', 'origin', 'main')
  await git(other, 'pull', bare, 'main')
  writeFileSync(join(other, 'colleague.txt'), 'theirs\n')
  await git(other, 'add', '-A')
  await git(other, 'commit', '-m', 'From a colleague')
  await git(other, 'push', bare, 'main')

  const script = join(dir, 'upload-pack.sh').replace(/\\/g, '/')
  writeFileSync(
    script,
    '#!/bin/sh\ndir=$(dirname "$0")\necho x > "$dir/waiting"\n' +
      'while [ ! -f "$dir/open" ]; do sleep 0.1; done\nexec git upload-pack "$@"\n',
    { mode: 0o755 }
  )
  await git(repo, 'config', 'remote.origin.uploadpack', `sh "${script}"`)
  return {
    waiting: () => existsSync(join(dir, 'waiting')),
    open: () => writeFileSync(join(dir, 'open'), ''),
    newSha: (await git(other, 'rev-parse', 'HEAD')).trim()
  }
}
