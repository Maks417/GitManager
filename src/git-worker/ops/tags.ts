/** The tags of a repository, with what the sidebar says about each. */
import { randomUUID } from 'crypto'
import type { TagInfo } from '@shared/ipc'
import { gitOk, runGit } from './shared'

type TagDetails = Omit<TagInfo, 'name'>

const SUBJECT_MAX = 200

/** A tag whose object is missing, in a damaged repository: it is still listed. */
const UNREADABLE: TagDetails = { sha: null, annotated: false, date: null, subject: null }

/** What is behind each tag's object, per repository: objects never change, so each is read once. */
const detailsCache = new Map<string, Map<string, TagDetails>>()
const CACHED_REPOS = 8

/** The time in a `committer` or `tagger` line of an object's header, and what follows the header. */
function parseObject(text: string, who: 'committer' | 'tagger'): { date: number | null; message: string } {
  const end = text.indexOf('\n\n')
  const header = end < 0 ? text : text.slice(0, end)
  const time = new RegExp(`^${who} .*> (\\d+) `, 'm').exec(header)?.[1]
  return { date: time ? Number(time) : null, message: end < 0 ? '' : text.slice(end + 2) }
}

function firstLine(message: string): string | null {
  const line = message.trimStart().split('\n', 1)[0]!.trim()
  // A signature follows the message, or stands alone without one.
  return line && !line.startsWith('-----BEGIN ') ? line.slice(0, SUBJECT_MAX) : null
}

/**
 * Reads what these tag refs point at, in one `cat-file`. Not `for-each-ref` with fields such as
 * `%(creatordate)`: one missing object fails that whole command, and Git for Windows can then hang instead of
 * exiting. Here a missing object is one line of the answer.
 */
async function readDetails(repoPath: string, ids: readonly string[]): Promise<Map<string, TagDetails>> {
  const commits = new Map<string, { sha: string; date: number | null }>()
  const annotations = new Map<string, { date: number | null; subject: string | null }>()
  // Contents may hold anything but this, so it can separate them.
  const mark = randomUUID()
  const result = await runGit({
    cwd: repoPath,
    args: ['cat-file', '--buffer', `--batch=${mark} %(objectname) %(objecttype) %(rest)`],
    // The commit a tag leads to, through any number of tags, and the tag object of an annotated one. Asking
    // for the object itself could bring the whole of a tagged file.
    input: ids.map((id) => `${id}^{commit} ${id}\n${id}^{tag} ${id}\n`).join('')
  })
  if (result.code !== 0) throw new Error(result.stderr.trim() || 'Could not read the tags.')
  const answers = result.stdout.replace(/^[0-9a-f]{40,64}\^\{(commit|tag)\} missing\n/gm, '').split(`${mark} `)
  for (const answer of answers.slice(1)) {
    const lineEnd = answer.indexOf('\n')
    const [sha = '', type, id = ''] = answer.slice(0, lineEnd).split(' ')
    const text = answer.slice(lineEnd + 1)
    if (type === 'commit') {
      commits.set(id, { sha, date: parseObject(text, 'committer').date })
    } else if (type === 'tag') {
      const { date, message } = parseObject(text, 'tagger')
      annotations.set(id, { date, subject: firstLine(message) })
    }
  }
  return new Map(
    ids.map((id): [string, TagDetails] => {
      const commit = commits.get(id)
      const annotation = annotations.get(id)
      if (!commit && !annotation) return [id, UNREADABLE]
      return [
        id,
        {
          sha: commit?.sha ?? null,
          annotated: annotation !== undefined,
          // Tags made by very old Git versions have no date of their own.
          date: annotation?.date ?? commit?.date ?? null,
          subject: annotation?.subject ?? null
        }
      ]
    })
  )
}

/** Every tag, in the order of their names as Git lists them. */
export async function getTags(repoPath: string): Promise<TagInfo[]> {
  const out = await gitOk(repoPath, ['for-each-ref', '--format=%(objectname) %(refname)', 'refs/tags'])
  const refs = out.split('\n').flatMap((line) => {
    const space = line.indexOf(' ')
    return space < 0 ? [] : [{ id: line.slice(0, space), name: line.slice(space + 1 + 'refs/tags/'.length) }]
  })
  const known = detailsCache.get(repoPath)
  const missing = [...new Set(refs.map((ref) => ref.id))].filter((id) => !known?.has(id))
  const read = missing.length > 0 ? await readDetails(repoPath, missing) : null

  // Only the tags there are now stay in the cache.
  const current = new Map<string, TagDetails>()
  const tags = refs.map(({ id, name }): TagInfo => {
    const details = known?.get(id) ?? read?.get(id) ?? UNREADABLE
    if (details !== UNREADABLE) current.set(id, details)
    return { name, ...details }
  })
  detailsCache.delete(repoPath)
  detailsCache.set(repoPath, current)
  if (detailsCache.size > CACHED_REPOS) detailsCache.delete(detailsCache.keys().next().value!)
  return tags
}
