import type { WorkTreeFile } from '@shared/ipc'

/** What the menu's rules need to know of the file it was opened on. */
interface MenuFile {
  /** The list's own answer, used until Git has said what is at the path now. */
  inWorkTree: boolean
  untracked?: boolean
  deletedInCommit?: boolean
  parentSha?: string
}

/** Why each item is disabled, or undefined where it works. */
export interface FileMenuReasons {
  history?: string
  blame?: string
  /** Blame at the commit the file is listed in, or at its parent when that commit deleted the file. */
  blameAtCommit?: string
  /** Everything that opens or shows the file itself. */
  open?: string
}

const NOT_COMMITTED = 'This file is not committed yet.'
const NOT_THERE = 'This file is not in the working tree now.'

export function fileMenuReasons(file: MenuFile, now: WorkTreeFile | null): FileMenuReasons {
  const { exists, blameable } = now ?? { exists: file.inWorkTree, blameable: file.inWorkTree }
  return {
    history: file.untracked ? NOT_COMMITTED : undefined,
    blame: file.untracked
      ? NOT_COMMITTED
      : !exists
        ? NOT_THERE
        : !blameable
          ? 'Git does not track a file at this path now.'
          : undefined,
    blameAtCommit: file.deletedInCommit && !file.parentSha ? 'This commit deleted the file.' : undefined,
    open: exists ? undefined : NOT_THERE
  }
}
