import type React from 'react'
import { FolderTree, List } from 'lucide-react'
import { useLayoutPrefsState } from '../state/LayoutProvider'
import { SegmentedControl } from './ui'

/** List or tree, for every list of changed files, saved as `AppPreferences.fileListView`. */
export function FileListViewSwitch(): React.JSX.Element {
  const { fileListView, setFileListView } = useLayoutPrefsState()
  return (
    <SegmentedControl
      className="file-view-switch"
      ariaLabel="File list view"
      value={fileListView}
      onChange={setFileListView}
      options={[
        { value: 'list', label: 'List', hint: 'Show files as a list', icon: <List size={14} strokeWidth={1.75} /> },
        { value: 'tree', label: 'Tree', hint: 'Show files in folders', icon: <FolderTree size={14} strokeWidth={1.75} /> }
      ]}
    />
  )
}
