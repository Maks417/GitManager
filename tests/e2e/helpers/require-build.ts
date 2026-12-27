import { existsSync } from 'fs'
import { resolve } from 'path'

/** The suite tests what is in out/ and builds nothing, so say so when there is nothing. */
export default function requireBuild(): void {
  const missing = ['main/index.js', 'preload/index.js', 'renderer/index.html'].filter(
    (file) => !existsSync(resolve('out', file))
  )
  if (missing.length > 0) {
    throw new Error(`No built app to test (missing: ${missing.map((file) => `out/${file}`).join(', ')}). Run "npx electron-vite build" first.`)
  }
}
