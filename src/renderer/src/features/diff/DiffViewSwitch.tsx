import type React from 'react'
import { Columns2, TextAlignJustify } from 'lucide-react'
import { SegmentedControl } from '../../components/ui'
import type { DiffNavigation } from '../../logic/diff-navigation'
import { useLayoutPrefsState } from '../../state/LayoutProvider'
import { DiffChangeButtons } from './DiffChangeButtons'
import { DiffTextToggles } from './DiffTextToggles'

/**
 * Word wrap and ignore whitespace, previous / next change of the diff below, and the inline or side-by-side layout for every file diff, saved as
 * `AppPreferences.diffView`. The diff's `FileDiffViewer` gets the same `navigation`.
 */
export function DiffViewSwitch({ navigation }: { navigation: DiffNavigation }): React.JSX.Element {
  const { diffView, setDiffView } = useLayoutPrefsState()
  return (
    <>
      <DiffTextToggles />
      <DiffChangeButtons navigation={navigation} />
      <SegmentedControl
        ariaLabel="Diff view"
        value={diffView}
        onChange={setDiffView}
        options={[
          {
            value: 'inline',
            label: 'Inline',
            hint: 'Show the changes in one file',
            icon: <TextAlignJustify size={14} strokeWidth={1.75} />
          },
          {
            value: 'side-by-side',
            label: 'Side by side',
            hint: 'Old and new file side by side',
            icon: <Columns2 size={14} strokeWidth={1.75} />
          }
        ]}
      />
    </>
  )
}
