import { useId, useState } from 'react'
import type React from 'react'
import { explainError } from '../../logic/git-error-hints'

/** An error message for a `Banner`: known Git errors as a plain sentence, with Git's own text behind "Details". */
export function ErrorText({ message, children }: { message: string; children?: React.ReactNode }): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const id = useId()
  const { text, details } = explainError(message)
  return (
    <div className="error-body">
      <div className="error-text" role="alert">
        {text}
        {children}
      </div>
      {details !== null && (
        <>
          <button type="button" className="error-details-toggle" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>
            {open ? 'Hide details' : 'Details'}
          </button>
          <pre id={id} className="error-raw" hidden={!open}>{details}</pre>
        </>
      )}
    </div>
  )
}
