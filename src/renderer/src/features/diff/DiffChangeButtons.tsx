import { useSyncExternalStore } from 'react'
import type React from 'react'
import { ArrowDown, ArrowUp } from 'lucide-react'
import { IconButton } from '../../components/ui'
import { ALT_PREFIX } from '../../lib/platform'
import type { DiffNavigation } from '../../logic/diff-navigation'

/** Previous and next change of the diff below; in the diff itself, Alt+↑ and Alt+↓. */
export function DiffChangeButtons({ navigation }: { navigation: DiffNavigation }): React.JSX.Element {
  const available = useSyncExternalStore(navigation.subscribe, navigation.available)
  return (
    <div className="diff-change-nav" role="group" aria-label="Changes in this diff">
      <IconButton
        label="Previous change"
        hint={`Previous change (${ALT_PREFIX}↑)`}
        disabled={!available}
        onClick={() => navigation.go('previous')}
      >
        <ArrowUp size={14} strokeWidth={1.75} />
      </IconButton>
      <IconButton
        label="Next change"
        hint={`Next change (${ALT_PREFIX}↓)`}
        disabled={!available}
        onClick={() => navigation.go('next')}
      >
        <ArrowDown size={14} strokeWidth={1.75} />
      </IconButton>
    </div>
  )
}
