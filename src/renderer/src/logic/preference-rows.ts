import type { AppPreferences, ExternalTool } from '@shared/ipc'
import { programName } from '@shared/program-name'

/** Preferences whose value is of type T. */
type KeysOf<T> = { [K in keyof AppPreferences]: AppPreferences[K] extends T ? K : never }[keyof AppPreferences]

interface ToggleRow {
  kind: 'toggle'
  key: KeysOf<boolean>
  label: string
  /** What it means, below the checkbox. */
  note?: string
}

/** One of a few values, shown as a segmented control. */
type ChoiceRow = {
  [K in 'theme' | 'detailDock' | 'fileListView' | 'diffView']: {
    kind: 'choice'
    key: K
    label: string
    options: { value: AppPreferences[K]; label: string }[]
  }
}['theme' | 'detailDock' | 'fileListView' | 'diffView']

/** A number of minutes, shown as a menu; only of use while the toggle `enabledBy` is on. */
interface MinutesRow {
  kind: 'minutes'
  key: 'backgroundFetchMinutes'
  enabledBy: KeysOf<boolean>
  label: string
  options: AppPreferences['backgroundFetchMinutes'][]
}

export type PreferenceRow = ToggleRow | ChoiceRow | MinutesRow

export interface PreferenceSection {
  title: string
  rows: PreferenceRow[]
}

/** The Preferences dialog, top to bottom; the Tools section follows. A new row needs nothing but an entry here. */
export const PREFERENCE_SECTIONS: PreferenceSection[] = [
  {
    title: 'Appearance',
    rows: [
      {
        kind: 'choice',
        key: 'theme',
        label: 'Theme',
        options: [
          { value: 'system', label: 'System' },
          { value: 'light', label: 'Light' },
          { value: 'dark', label: 'Dark' }
        ]
      },
      {
        kind: 'choice',
        key: 'detailDock',
        label: 'Inspector position',
        options: [
          { value: 'bottom', label: 'Bottom' },
          { value: 'right', label: 'Right' }
        ]
      },
      {
        kind: 'choice',
        key: 'fileListView',
        label: 'Lists of changed files',
        options: [
          { value: 'list', label: 'List' },
          { value: 'tree', label: 'Tree' }
        ]
      }
    ]
  },
  {
    title: 'Diffs',
    rows: [
      {
        kind: 'choice',
        key: 'diffView',
        label: 'Default view',
        options: [
          { value: 'inline', label: 'Inline' },
          { value: 'side-by-side', label: 'Side by side' }
        ]
      },
      { kind: 'toggle', key: 'syntaxHighlighting', label: 'Syntax colors' },
      { kind: 'toggle', key: 'diffWordWrap', label: 'Wrap long lines' },
      {
        kind: 'toggle',
        key: 'diffIgnoreWhitespace',
        label: 'Ignore whitespace at the start and end of lines',
        note: 'While on, hunks and lines cannot be staged from the diff.'
      }
    ]
  },
  {
    title: 'Repositories',
    rows: [
      {
        kind: 'toggle',
        key: 'liveStatusWatch',
        label: 'Watch files for changes',
        note: 'When off, changes made outside the app show only after your next Git action here or when you switch repositories.'
      },
      {
        kind: 'toggle',
        key: 'backgroundFetch',
        label: 'Fetch in the background',
        note: 'Contacts the remotes of the open repository to keep incoming commits and remote branches up to date. It only fetches: it never pulls, merges or changes your files.'
      },
      {
        kind: 'minutes',
        key: 'backgroundFetchMinutes',
        enabledBy: 'backgroundFetch',
        label: 'Fetch every',
        options: [5, 15, 30, 60]
      }
    ]
  },
  {
    title: 'Updates',
    rows: [
      {
        kind: 'toggle',
        key: 'checkUpdatesOnStart',
        label: 'Check for updates automatically',
        note: 'When the app starts and every few hours while it is open. Help → Check for Updates always works.'
      }
    ]
  }
]

/** The programs offered for one tool: those found, and the saved one when it is not among them. */
export function toolOptions(found: readonly ExternalTool[], saved: string | null): ExternalTool[] {
  if (!saved || found.some((tool) => tool.path === saved)) return [...found]
  return [...found, { name: programName(saved), path: saved }]
}
