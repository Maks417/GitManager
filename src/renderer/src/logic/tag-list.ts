import type { TagInfo } from '@shared/ipc'

/** Rows the list renders at first, and how many more each "Show more" adds. */
export const TAG_ROWS = 200

/** Numbers in names count as numbers: v1.10 comes after v1.9. */
const byName = new Intl.Collator('en', { numeric: true })

/**
 * Newest first, by the tag's date. Tags of one moment (several on a commit) go by name, the highest version
 * first, and tags without a date come last.
 */
export function sortTags(tags: readonly TagInfo[]): TagInfo[] {
  return [...tags].sort((a, b) => (b.date ?? -Infinity) - (a.date ?? -Infinity) || byName.compare(b.name, a.name))
}

/** The hint of a tag's row: what kind of tag, its date, and the first line of its message. */
export function describeTag(tag: TagInfo): string {
  const date =
    tag.date === null ? '' : `, ${new Date(tag.date * 1000).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })}`
  const kind = tag.annotated ? 'Annotated tag' : tag.sha ? 'Lightweight tag' : 'Tag'
  return `${tag.name}\n${kind}${date}${tag.subject ? `\n${tag.subject}` : ''}`
}
