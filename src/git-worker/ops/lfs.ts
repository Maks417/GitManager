/** Tells Git LFS files in a diff by their pointers. Nothing here runs a filter or downloads anything. */
import type { LfsChange, LfsSide } from '@shared/ipc'
import { parseLfsPointer } from '@shared/lfs-pointer'

/** One side of a diff as it was read, and how to find its size when it turns out to be real content. */
export interface LfsInput {
  text: string
  /** Bytes, or null when the file does not exist on this side. */
  size: () => Promise<number | null>
}

/**
 * What to say about a file when either side is an LFS pointer; undefined for every other file. The other side can be
 * the real content: the work tree has it when Git LFS is installed, and so has a commit from before the file moved to LFS.
 */
export async function lfsChange(old: LfsInput, neu: LfsInput): Promise<LfsChange | undefined> {
  const pointers = [parseLfsPointer(old.text), parseLfsPointer(neu.text)] as const
  if (!pointers[0] && !pointers[1]) return undefined
  const side = async (pointer: LfsSide | null, input: LfsInput): Promise<LfsSide | null> => {
    if (pointer) return pointer
    const size = await input.size()
    return size === null ? null : { oid: null, size }
  }
  const [oldSide, newSide] = await Promise.all([side(pointers[0], old), side(pointers[1], neu)])
  return { old: oldSide, new: newSide }
}
