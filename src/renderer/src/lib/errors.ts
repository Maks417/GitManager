import { unwrapIpcError } from '../logic/ipc-error'

/** The message to show for anything thrown, without Electron's IPC wrapper. */
export function toErrorMessage(err: unknown): string {
  return unwrapIpcError(err instanceof Error ? err.message : String(err)) || 'Something went wrong'
}
