import type { MergeSides } from '@shared/ipc'

const BOM = '\uFEFF'

const stripBom = (text: string): string => (text.startsWith(BOM) ? text.slice(1) : text)

export interface EditableSides extends MergeSides {
  /** What the result file starts with before its first line; put back in front of the text on save. */
  bom: string
}

/**
 * Take the byte order mark off the texts. Monaco drops it from an editor's value, so a result saved from the editor
 * would lose it. When the result has none in front, the first line may be part of a conflict that still holds the
 * mark, so the sides stay as they are: they are matched with the conflict's lines.
 */
export function takeBom(sides: MergeSides): EditableSides {
  if (!sides.result.startsWith(BOM)) return { ...sides, bom: '' }
  return {
    ...sides,
    base: stripBom(sides.base),
    ours: stripBom(sides.ours),
    theirs: stripBom(sides.theirs),
    result: stripBom(sides.result),
    bom: BOM
  }
}
