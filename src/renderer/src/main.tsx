// First, so that it also hears errors from the modules below.
import { reportError } from './lib/error-reporting'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource/ibm-plex-sans/400.css'
import '@fontsource/ibm-plex-sans/500.css'
import '@fontsource/ibm-plex-sans/600.css'
import '@fontsource/ibm-plex-mono/400.css'
import '@fontsource/ibm-plex-mono/500.css'
import { App } from './App'
import { ErrorBoundary } from './components/ui'
import { loadMonacoViews } from './features/lazy-monaco-views'
import { resolveAndApplyTheme } from './lib/theme'
import { isFileDrag } from './logic/folder-drop'
import './styles/global.css'

resolveAndApplyTheme('system')

// Dropping a file onto the window would navigate to it; the main process blocks that too. Set here, so that it
// also holds when the app itself (FolderDropTarget) is not on the page.
window.addEventListener('dragover', (e) => {
  if (isFileDrag(e.dataTransfer?.types)) e.preventDefault()
})
window.addEventListener('drop', (e) => {
  if (isFileDrag(e.dataTransfer?.types)) e.preventDefault()
})

createRoot(document.getElementById('root')!, {
  // Only an error in the outermost boundary itself gets here; the boundaries report what they catch.
  onUncaughtError: (error, info) => {
    console.error(error)
    reportError('react', error, { componentStack: info.componentStack })
  }
}).render(
  <StrictMode>
    <ErrorBoundary area="app" variant="app">
      <App />
    </ErrorBoundary>
  </StrictMode>
)

// Monaco is most of the app's code. Loaded once the window has painted, while Git reads the first commits, it is
// there for the first diff without holding up the window. A failure shows in the view that needs it.
requestAnimationFrame(() => setTimeout(() => void loadMonacoViews().catch(() => undefined)))
