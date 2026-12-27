import { useState } from 'react'
import type React from 'react'
import { Eye, EyeOff } from 'lucide-react'
import type { CredentialPrompt } from '@shared/ipc'
import { Banner, Button, IconButton, Input, Modal } from '../../components/ui'
import { submitOnEnter } from '../../lib/submit-on-enter'
import { describeCredentialPrompt } from '../../logic/credential-prompt'

interface Props {
  prompt: CredentialPrompt
  /** Null for Cancel. */
  onAnswer: (answer: string | null) => void
}

/** Asks for what Git or SSH needs to go on: a user name, a password or token, a passphrase, or a yes. */
export function CredentialDialog({ prompt, onAnswer }: Props): React.JSX.Element {
  const [value, setValue] = useState('')
  const [shown, setShown] = useState(false)
  const text = describeCredentialPrompt(prompt)
  const name = prompt.repoPath.split(/[\\/]/).filter(Boolean).at(-1) ?? prompt.repoPath

  const submit = (): void => {
    if (value) onAnswer(value)
  }

  return (
    <Modal
      title={text.title}
      className="credential-dialog"
      onClose={() => onAnswer(null)}
      onDialogKeyDown={text.label ? submitOnEnter(submit) : undefined}
      footer={
        <div className="modal-actions">
          {/* A yes to an unknown server is given on its own button: focus starts on Cancel. */}
          <Button autoFocus={!text.label} onClick={() => onAnswer(null)}>
            Cancel
          </Button>
          {text.label ? (
            <Button variant="primary" disabled={!value} onClick={submit}>
              Continue
            </Button>
          ) : (
            <Button variant="danger" onClick={() => onAnswer('yes')}>
              Trust and connect
            </Button>
          )}
        </div>
      }
    >
      <dl className="credential-subject">
        <dt>{text.operation}</dt>
        <dd>
          <strong>{name}</strong>
          <span className="muted">{prompt.repoPath}</span>
        </dd>
        {prompt.remotes.length > 0 && (
          <>
            <dt>{prompt.operation === 'clone' ? 'From' : 'Remote'}</dt>
            <dd>{prompt.remotes.join(', ')}</dd>
          </>
        )}
        {prompt.username && prompt.kind !== 'username' && (
          <>
            <dt>User</dt>
            <dd>{prompt.username}</dd>
          </>
        )}
        {prompt.keyPath && (
          <>
            <dt>Key</dt>
            <dd>{prompt.keyPath}</dd>
          </>
        )}
      </dl>
      {text.warnings.map((warning) => (
        <Banner key={warning} tone="warning">
          {warning}
        </Banner>
      ))}
      {text.quote && <pre className="credential-quote">{text.quote}</pre>}
      {text.label && (
        <div className="field">
          <label className="field-label" htmlFor="credential-answer">
            {text.label}
          </label>
          <div className="row-inline">
            <Input
              id="credential-answer"
              className="w-full"
              type={text.secret && !shown ? 'password' : 'text'}
              value={value}
              autoFocus
              autoComplete="off"
              autoCapitalize="off"
              spellCheck={false}
              maxLength={8000}
              onChange={(e) => setValue(e.target.value)}
            />
            {text.secret && (
              <IconButton label={shown ? 'Hide' : 'Show'} aria-pressed={shown} onClick={() => setShown(!shown)}>
                {shown ? <EyeOff size={16} aria-hidden /> : <Eye size={16} aria-hidden />}
              </IconButton>
            )}
          </div>
        </div>
      )}
      {text.hint && <p className="muted text-sm credential-hint">{text.hint}</p>}
    </Modal>
  )
}
