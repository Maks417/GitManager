import { Component, useState } from 'react'
import type React from 'react'
import { reportError } from '../../lib/error-reporting'
import { toErrorMessage } from '../../lib/errors'
import { buildErrorDetails } from '../../logic/error-details'
import { ReloadNeededError } from '../../logic/reload-needed'
import { Button } from './Button'
import { Modal } from './Modal'

interface ErrorBoundaryProps {
  /** The part of the window inside, as named in the log and in the copied details. */
  area: string
  /** `app` replaces the window, `pane` one pane (default), `dialog` is a dialog of its own. */
  variant?: 'app' | 'pane' | 'dialog'
  /** Classes of the pane the fallback stands in for, so that it takes the same place in the layout. */
  className?: string
  /** Another value (another repository, another commit) tries again by itself. */
  resetKey?: string
  /** `dialog` only: closes what failed, so that it is not shown again. */
  onClose?: () => void
  children: React.ReactNode
}

interface ErrorBoundaryState {
  failure: { error: unknown } | null
  componentStack: string | null
}

const NO_FAILURE: ErrorBoundaryState = { failure: null, componentStack: null }

/** Keeps an exception thrown while rendering to its part of the window; without one, React removes the whole page. */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = NO_FAILURE

  static getDerivedStateFromError(error: unknown): Partial<ErrorBoundaryState> {
    return { failure: { error } }
  }

  componentDidCatch(error: unknown, info: React.ErrorInfo): void {
    const componentStack = info.componentStack ?? null
    this.setState({ componentStack })
    reportError('boundary', error, { area: this.props.area, componentStack })
  }

  componentDidUpdate(prevProps: ErrorBoundaryProps): void {
    if (this.state.failure && prevProps.resetKey !== this.props.resetKey) this.reset()
  }

  reset = (): void => this.setState(NO_FAILURE)

  close = (): void => {
    this.props.onClose?.()
    this.reset()
  }

  render(): React.ReactNode {
    const { failure, componentStack } = this.state
    if (!failure) return this.props.children
    const { area, variant = 'pane', className = '' } = this.props
    const message = toErrorMessage(failure.error)
    const reload = (
      <Button variant={variant === 'dialog' ? 'default' : 'primary'} onClick={() => void window.gitManager.app.reloadWindow()}>
        Reload window
      </Button>
    )
    const reloadOnly = variant === 'app' || failure.error instanceof ReloadNeededError
    const copy = <CopyDetailsButton area={area} error={failure.error} componentStack={componentStack} />

    if (variant === 'dialog') {
      return (
        <Modal
          title="Something went wrong"
          onClose={this.close}
          footer={
            <div className="modal-actions">
              {copy}
              {reloadOnly ? reload : <Button onClick={this.reset}>Try again</Button>}
              <Button variant="primary" onClick={this.close}>
                Close
              </Button>
            </div>
          }
        >
          <p>This dialog could not be shown.</p>
          <p className="muted">{message}</p>
        </Modal>
      )
    }
    return (
      <div className={['error-fallback', className].filter(Boolean).join(' ')} role="alert">
        <p>{variant === 'app' ? 'Something went wrong' : 'This part of the window could not be shown.'}</p>
        <p className="error-detail">{message}</p>
        <div className="error-actions">
          {reloadOnly ? reload : <Button onClick={this.reset}>Try again</Button>}
          {copy}
        </div>
      </div>
    )
  }
}

function CopyDetailsButton({
  area,
  error,
  componentStack
}: {
  area: string
  error: unknown
  componentStack: string | null
}): React.JSX.Element {
  const [label, setLabel] = useState('Copy details')
  const copy = async (): Promise<void> => {
    try {
      const version = await window.gitManager.app.getInfo().then(
        (info) => info.version,
        () => '(unknown version)'
      )
      const stack = error instanceof Error ? error.stack : null
      await navigator.clipboard.writeText(
        buildErrorDetails({ version, area, message: toErrorMessage(error), stack, componentStack })
      )
      setLabel('Copied')
    } catch {
      setLabel('Could not copy')
    }
  }
  return <Button onClick={() => void copy()}>{label}</Button>
}
