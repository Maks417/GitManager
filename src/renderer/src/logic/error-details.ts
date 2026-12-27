export interface ErrorDetails {
  version: string
  area: string
  message: string
  stack?: string | null
  componentStack?: string | null
}

/** The text of "Copy details": enough for a bug report without the log. */
export function buildErrorDetails({ version, area, message, stack, componentStack }: ErrorDetails): string {
  const parts = [`Git Manager ${version}\nError in: ${area}\n${message}`]
  if (componentStack?.trim()) parts.push(`Component stack:\n${componentStack.replace(/^\n+/, '').trimEnd()}`)
  if (stack?.trim()) parts.push(`Stack:\n${stack.trim()}`)
  return parts.join('\n\n')
}

/** Noise that is no failure: a skipped resize notification, and editor work that Monaco cancelled itself. */
export function isHarmlessError(error: unknown, message: string): boolean {
  if (message.startsWith('ResizeObserver loop')) return true
  return error instanceof Error && error.name === 'Canceled' && error.message === 'Canceled'
}
