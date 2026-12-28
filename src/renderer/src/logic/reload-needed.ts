/**
 * A part of the app that did not load and cannot be loaded again in this page: Chromium remembers a failed module
 * until the page reloads. The error boundary offers that instead of another try, which would fail the same way.
 */
export class ReloadNeededError extends Error {
  constructor(message: string, cause: unknown) {
    super(message, { cause })
    this.name = 'ReloadNeededError'
    // The log and "Copy details" take the stack along: what went wrong is in the cause.
    this.stack = `${this.name}: ${message}\nCaused by: ${cause instanceof Error ? (cause.stack ?? cause.message) : String(cause)}`
  }
}
