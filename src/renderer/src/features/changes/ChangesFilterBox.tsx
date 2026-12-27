import { useRef } from 'react'
import type React from 'react'
import { Search, X } from 'lucide-react'
import { IconButton } from '../../components/ui'

/** Focuses the filter of the Changes view; false when it is not on screen (a clean tree, another view). */
export function focusChangesFilter(): boolean {
  const input = document.querySelector<HTMLInputElement>('[data-changes-filter]')
  if (!input) return false
  input.focus()
  input.select()
  return true
}

interface ChangesFilterBoxProps {
  value: string
  onChange: (value: string) => void
  /** ↓, Enter, or Escape in the empty box: go on to the files. */
  onLeave: () => void
}

/** Narrows the staged and the unstaged list as you type. Escape clears the text, a second one leaves the box. */
export function ChangesFilterBox({ value, onChange, onLeave }: ChangesFilterBoxProps): React.JSX.Element {
  const ref = useRef<HTMLInputElement>(null)
  return (
    <div className="search-field changes-filter" role="search">
      <Search className="search-field-icon" size={14} strokeWidth={1.75} aria-hidden />
      <input
        ref={ref}
        data-changes-filter
        className="search"
        aria-label="Filter files"
        placeholder="Filter files"
        title="Filter files by path: words in any order, or * and ? as wildcards"
        value={value}
        autoComplete="off"
        spellCheck={false}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return
          if (e.key === 'Escape' && value) {
            e.preventDefault()
            onChange('')
          } else if (e.key === 'Escape' || e.key === 'ArrowDown' || e.key === 'Enter') {
            e.preventDefault()
            onLeave()
          }
        }}
      />
      {value && (
        <IconButton
          label="Clear file filter"
          className="has-hint-end changes-filter-clear"
          onClick={() => {
            onChange('')
            ref.current?.focus()
          }}
        >
          <X size={14} strokeWidth={1.75} />
        </IconButton>
      )}
    </div>
  )
}
