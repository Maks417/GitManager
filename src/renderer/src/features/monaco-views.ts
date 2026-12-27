// The views that draw with Monaco, and Monaco itself: one chunk that lazy-monaco-views loads. Import a view from
// there, never from here or from its own file, or Monaco goes back into the bundle the window starts with.
import { setupMonaco } from '../lib/monaco'

setupMonaco()

export { BlameModal } from './blame/BlameModal'
export { FileDiffViewer } from './diff/FileDiffViewer'
export { MergeEditorModal } from './merge-editor/MergeEditorModal'
