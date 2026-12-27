/** The file Git keeps in place of a Git LFS file: https://github.com/git-lfs/git-lfs/blob/main/docs/spec.md */
export interface LfsPointer {
  /** SHA-256 of the real content, in hex. */
  oid: string
  /** Bytes of the real content. */
  size: number
}

/** The first line of every pointer. The spec asks for a plain string comparison. */
export const LFS_VERSION_LINE = 'version https://git-lfs.github.com/spec/v1'

/** "Pointer files must be less than 1024 bytes in size." */
const POINTER_LIMIT = 1024

/**
 * Reads an LFS pointer, or null for any other text. Told by its content, not by `.gitattributes`: a repository can
 * have pointers without the attribute, and files with the attribute that were never converted.
 *
 * Extension lines (`ext-0-name sha256:…`) are allowed. So are Windows line endings, which Git writes to the work tree
 * when the attributes do not say `-text`.
 */
export function parseLfsPointer(text: string): LfsPointer | null {
  // Pointers are ASCII but for the names of extensions, so the length in characters never exceeds the bytes.
  if (text.length >= POINTER_LIMIT || !text.startsWith(LFS_VERSION_LINE)) return null
  const lines = text.replace(/\r\n/g, '\n').split('\n')
  // Every line ends with a line break, the last one included.
  if (lines.pop() !== '' || lines.shift() !== LFS_VERSION_LINE) return null
  const values = new Map<string, string>()
  for (const line of lines) {
    const pair = /^([a-z0-9.-]+) (.+)$/.exec(line)
    if (!pair || values.has(pair[1]!)) return null
    values.set(pair[1]!, pair[2]!)
  }
  const oid = /^sha256:([0-9a-f]{64})$/.exec(values.get('oid') ?? '')?.[1]
  const size = values.get('size') ?? ''
  if (!oid || !/^\d+$/.test(size) || !Number.isSafeInteger(Number(size))) return null
  return { oid, size: Number(size) }
}
