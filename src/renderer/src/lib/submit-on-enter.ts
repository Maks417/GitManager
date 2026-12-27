import type React from 'react'
import { enterSubmitsForm, type DialogKey } from '../logic/dialog-enter'

export const dialogKey = (e: React.KeyboardEvent): DialogKey => ({
  key: e.key,
  repeat: e.repeat,
  isComposing: e.nativeEvent.isComposing,
  ctrlKey: e.ctrlKey,
  metaKey: e.metaKey,
  altKey: e.altKey,
  shiftKey: e.shiftKey
})

/** `onDialogKeyDown` for a form dialog: Enter in a single-line field does what the primary button does. */
export function submitOnEnter(submit: () => void): (e: React.KeyboardEvent<HTMLDivElement>) => void {
  return (e) => {
    if (e.defaultPrevented || !enterSubmitsForm(dialogKey(e), e.target as HTMLInputElement)) return
    e.preventDefault()
    submit()
  }
}
