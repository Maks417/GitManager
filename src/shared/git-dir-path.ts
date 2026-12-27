/** Characters HFS+ (macOS) ignores in file names, so `.g<U+200C>it` opens `.git` there. */
const HFS_IGNORED = /[\u200c-\u200f\u202a-\u202e\u206a-\u206f\ufeff]/g

/**
 * Whether a repository-relative path goes through a `.git` folder: Git's own settings, hooks and data, which no
 * file operation of the app may read or write. Covers the spellings that open the same folder and that Git refuses
 * to track as well: any case, trailing dots and spaces, an NTFS stream (`.git::$INDEX_ALLOCATION`), and the 8.3
 * short name `git~1`.
 */
export function hasGitDirSegment(path: string): boolean {
  return path.split(/[\\/]/).some((segment) => /^(\.git|git~1)[. ]*(:.*)?$/is.test(segment.replace(HFS_IGNORED, '')))
}
