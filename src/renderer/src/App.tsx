import type React from 'react'
import { useMenuCommands } from './hooks/useMenuCommands'
import { useMenuStateReport } from './hooks/useMenuStateReport'
import { usePaneCycling } from './hooks/usePaneCycling'
import { AppToolbar } from './shell/AppToolbar'
import { DialogsLayer } from './shell/DialogsLayer'
import { FolderDropTarget } from './shell/FolderDropTarget'
import { SuccessLine } from './shell/SuccessLine'
import { WelcomeScreen } from './shell/WelcomeScreen'
import { WorkspaceShell } from './shell/WorkspaceShell'
import { StartupScreen } from './shell/StartupScreen'
import { startupView } from './logic/startup-view'
import { AppProviders } from './state/AppProviders'
import { useSession } from './state/RepoSessionProvider'

export function App(): React.JSX.Element {
  return (
    <AppProviders>
      <GlobalCommands />
      <div className="app-shell">
        <AppToolbar />
        <MainView />
        <DialogsLayer />
        <FolderDropTarget />
        <SuccessLine />
      </div>
    </AppProviders>
  )
}

/** Subscribes to application-menu commands and app-wide keys (F6); renders nothing. */
function GlobalCommands(): null {
  useMenuCommands()
  useMenuStateReport()
  usePaneCycling()
  return null
}

function MainView(): React.JSX.Element {
  const { activeRepo, repos, startupStatus } = useSession()
  const view = startupView(Boolean(activeRepo), repos.length, startupStatus)
  if (view === 'workspace') return <WorkspaceShell />
  return view === 'welcome' ? <WelcomeScreen /> : <StartupScreen />
}
