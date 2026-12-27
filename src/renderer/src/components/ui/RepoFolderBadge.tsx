import type React from 'react'
import { RefPill } from './Badge'

/** Marks a row of a file list that is a submodule, or another repository that is none; nothing for a file. */
export function RepoFolderBadge({
  submodule,
  nestedRepo,
  title
}: {
  submodule?: boolean
  nestedRepo?: boolean
  title?: string
}): React.JSX.Element | null {
  if (submodule) return <RefPill title={title}>Submodule</RefPill>
  return nestedRepo ? <RefPill title={title ?? 'Nested repository — not a submodule'}>Nested repo</RefPill> : null
}
