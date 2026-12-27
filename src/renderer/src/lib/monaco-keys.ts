import * as monaco from './monaco-api'

let installed = false

/**
 * Tab and Shift+Tab leave a read-only editor, as they leave any other control. Monaco binds Tab in every
 * editor, read-only ones included; in those the key is kept from Monaco's keybindings and the browser
 * moves focus instead. Done here for all of them, so that no editor has to set `tabFocusMode`.
 * Editable editors (the merge result) still indent with Tab.
 */
export function letTabLeaveReadOnlyEditors(): void {
  if (installed) return
  installed = true
  monaco.editor.onDidCreateEditor((editor) => {
    editor.onKeyDown((e) => {
      if (e.keyCode !== monaco.KeyCode.Tab || e.ctrlKey || e.altKey || e.metaKey) return
      if (!editor.getOption(monaco.editor.EditorOption.readOnly)) return
      // Monaco's keybinding listener sits on an ancestor of the element that takes the editor's input.
      e.stopPropagation()
    })
  })
}
