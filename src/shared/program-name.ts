/** How a program is named to the user: its file name without `.exe` or `.app`. */
export function programName(path: string): string {
  const file = path.replace(/[\\/]+$/, '').split(/[\\/]/).pop() ?? ''
  return file.replace(/\.(exe|app)$/i, '') || path
}
