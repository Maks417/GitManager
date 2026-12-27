/** A run that was stopped through its AbortSignal, or work that was dropped before it started. */
export class GitCancelledError extends Error {
  constructor(message = 'Cancelled') {
    super(message)
    this.name = 'GitCancelledError'
  }
}
