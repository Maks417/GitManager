/** Takes Electron's wrapper off: "Error invoking remote method 'git:pull': Error: fatal: …" becomes "fatal: …". */
export function unwrapIpcError(message: string): string {
  return message.replace(/^(?:Uncaught )?(?:Error: )?Error invoking remote method '[^']+':\s*(?:\w*Error:\s*)?/i, '').trim()
}
