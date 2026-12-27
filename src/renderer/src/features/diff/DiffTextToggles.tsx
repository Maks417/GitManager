import type React from 'react'
import { Space, WrapText } from 'lucide-react'
import { IconButton } from '../../components/ui'
import { useLayoutPrefsState } from '../../state/LayoutProvider'

/**
 * Word wrap and ignore whitespace for every file diff, saved as `AppPreferences.diffWordWrap` and
 * `AppPreferences.diffIgnoreWhitespace`. `FileDiffViewer` reads both itself.
 */
export function DiffTextToggles(): React.JSX.Element {
  const { diffWordWrap, setDiffWordWrap, diffIgnoreWhitespace, setDiffIgnoreWhitespace } = useLayoutPrefsState()
  return (
    <div className="diff-text-toggles" role="group" aria-label="Diff text">
      <IconButton
        label="Word wrap"
        hint={diffWordWrap ? 'Long lines are wrapped' : 'Long lines are not wrapped'}
        className="toggle-btn"
        aria-pressed={diffWordWrap}
        onClick={() => setDiffWordWrap(!diffWordWrap)}
      >
        <WrapText size={14} strokeWidth={1.75} />
      </IconButton>
      <IconButton
        label="Ignore whitespace"
        hint={
          diffIgnoreWhitespace
            ? 'Whitespace changes at line starts and ends are hidden'
            : 'Whitespace changes are shown'
        }
        className="toggle-btn"
        aria-pressed={diffIgnoreWhitespace}
        onClick={() => setDiffIgnoreWhitespace(!diffIgnoreWhitespace)}
      >
        <Space size={14} strokeWidth={1.75} />
      </IconButton>
    </div>
  )
}
