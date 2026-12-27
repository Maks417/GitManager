import { useId, useRef, useState } from 'react'
import type React from 'react'
import { Search, X } from 'lucide-react'
import { keyCaps, shortcutKeys, shortcutSections, spokenKeys, type Shortcut } from '@shared/shortcuts'
import { IconButton, Modal } from '../../components/ui'
import { IS_MAC } from '../../lib/platform'

/** The keys of one shortcut as key caps; screen readers get their names instead of the symbols. */
function ShortcutKeys({ shortcut }: { shortcut: Shortcut }): React.JSX.Element {
  return (
    <span className="shortcut-keys">
      {shortcutKeys(shortcut, IS_MAC).map((keys) => (
        <span key={keys} className="shortcut-chord" role="img" aria-label={spokenKeys(keys, IS_MAC)}>
          {keyCaps(keys, IS_MAC).map((cap) => (
            <kbd key={cap}>{cap}</kbd>
          ))}
        </span>
      ))}
    </span>
  )
}

/** Help → Keyboard Shortcuts. The filter stays in place and the list scrolls below it. */
export function ShortcutsModal({ onClose }: { onClose: () => void }): React.JSX.Element {
  const [query, setQuery] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const id = useId()
  const sections = shortcutSections(query, IS_MAC)

  return (
    <Modal title="Keyboard shortcuts" onClose={onClose} className="shortcuts-modal" bodyClassName="shortcuts-body">
      <div className="search-field shortcuts-filter" role="search">
        <Search className="search-field-icon" size={14} strokeWidth={1.75} aria-hidden />
        <input
          ref={inputRef}
          autoFocus
          className="search"
          aria-label="Filter shortcuts"
          placeholder="Filter by action or key"
          value={query}
          autoComplete="off"
          spellCheck={false}
          onChange={(e) => {
            setQuery(e.target.value)
            if (listRef.current) listRef.current.scrollTop = 0
          }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing || (e.key !== 'ArrowDown' && e.key !== 'PageDown')) return
            // On to the list, where the arrow and page keys scroll.
            e.preventDefault()
            listRef.current?.focus()
          }}
        />
        {query && (
          <IconButton
            label="Clear filter"
            className="has-hint-end search-clear"
            onClick={() => {
              setQuery('')
              inputRef.current?.focus()
            }}
          >
            <X size={14} strokeWidth={1.75} />
          </IconButton>
        )}
      </div>
      <div ref={listRef} className="shortcuts-list" role="region" aria-label="Shortcuts" tabIndex={0}>
        {sections.map(({ group, shortcuts }) => (
          <section key={group} aria-labelledby={`${id}-${group}`}>
            <h4 id={`${id}-${group}`}>{group}</h4>
            <ul>
              {shortcuts.map((shortcut) => (
                <li key={shortcut.id}>
                  <span className="shortcut-description">{shortcut.description}</span>
                  <ShortcutKeys shortcut={shortcut} />
                </li>
              ))}
            </ul>
          </section>
        ))}
        <p className="muted shortcuts-empty" role="status">
          {sections.length === 0 ? 'No shortcut matches.' : ''}
        </p>
      </div>
    </Modal>
  )
}
