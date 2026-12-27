/**
 * Dependency and cache folders, and editor or system temp files, that are rarely tracked and churn heavily.
 * The watcher drops their changes as they arrive unless the repository does track them. Build output folders
 * (`dist`, `build`, `out`, `vendor`, …) are often tracked, so Git's ignore rules decide those.
 */
const NOISY_FOLDERS = [
  'node_modules', '.pnpm-store', 'bower_components', '.next', '.nuxt', '.turbo', '__pycache__', '.venv', 'venv',
  '.cache', '.parcel-cache', '.vs', '.gradle'
]
const NOISY_FILES = ['.DS_Store', 'Thumbs.db', 'desktop.ini']
const NOISY_EXTENSIONS = ['swp', 'swo', 'tmp', 'temp', 'bak']

const either = (names: string[]): string => names.map((name) => name.replace(/\./g, '\\.')).join('|')

/** Up to and including the outermost noisy folder. */
const NOISY_FOLDER_RE = new RegExp(`^(?:[^/]+/)*?(?:${either(NOISY_FOLDERS)})(?=/|$)`, 'i')
const NOISY_FILE_RE = new RegExp(`(?:^|/)(?:${either(NOISY_FILES)})$|\\.(?:${either(NOISY_EXTENSIONS)})$|~$`, 'i')

/** The same names as pathspecs, for asking Git which tracked files have them. */
export const NOISE_PATHSPECS = [
  ...NOISY_FOLDERS.flatMap((name) => [name, `${name}/**`]),
  ...NOISY_FILES,
  ...NOISY_EXTENSIONS.map((extension) => `*.${extension}`),
  '*~'
].map((pattern) => `:(glob,icase)**/${pattern}`)

/** What a repository tracks in spite of a noisy name. Lower case: file systems and Git may differ in case. */
export interface TrackedNoise {
  /** Outermost noisy folders that hold a tracked file. */
  folders: string[]
  /** Tracked files whose own name is noisy. */
  files: string[]
}

export function isNoisyPath(rel: string): boolean {
  return NOISY_FOLDER_RE.test(rel) || NOISY_FILE_RE.test(rel)
}

/** Sorts tracked paths with noisy names into the folders and files that matter after all. */
export function collectTrackedNoise(trackedPaths: string[]): TrackedNoise {
  const folders = new Set<string>()
  const files: string[] = []
  for (const path of trackedPaths) {
    const rel = path.toLowerCase()
    const folder = NOISY_FOLDER_RE.exec(rel)?.[0]
    if (folder) folders.add(folder)
    if (NOISY_FILE_RE.test(rel)) files.push(rel)
  }
  return { folders: [...folders], files }
}

/**
 * Whether a change to this noisy path can matter. Anything in a noisy folder that holds a tracked file does (Git's
 * ignore rules then decide, as for other folders); a file with a noisy name only when it is tracked itself.
 */
export function createNoiseLookup(tracked: TrackedNoise): (rel: string) => boolean {
  const folders = new Set(tracked.folders)
  const files = new Set(tracked.files)
  return (path) => {
    const rel = path.toLowerCase()
    const folder = NOISY_FOLDER_RE.exec(rel)?.[0]
    if (folder && !folders.has(folder)) return false
    return !NOISY_FILE_RE.test(rel) || files.has(rel)
  }
}
