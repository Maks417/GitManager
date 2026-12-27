import type React from 'react'
import { Button } from '../components/ui'
import { useExternalTools } from '../hooks/useExternalTools'
import { GIT_STILL_MISSING } from '../lib/copy'
import { GIT_DOWNLOAD_URL } from '../lib/git-install'
import { useSession, useSessionActions } from '../state/RepoSessionProvider'
import { ErrorQueue } from './ErrorQueue'
import { useGitCheck } from './useGitCheck'

export function StartupScreen(): React.JSX.Element {
  const { startupStatus, gitMissing } = useSession()
  const { openLink } = useExternalTools()
  const { retryStartup } = useSessionActions()
  const { checking, stillMissing, check } = useGitCheck()
  const failed = startupStatus === 'failed'
  return (
    <div className="empty-state" data-testid="startup-screen">
      <div>
        <ErrorQueue />
        <p role="status">{failed
          ? 'Could not open your saved repositories.'
          : gitMissing ? 'Install Git to open your saved repositories.' : 'Opening repositories…'}</p>
        <div className="startup-actions">
          {gitMissing && <Button onClick={() => openLink(GIT_DOWNLOAD_URL)}>Install Git</Button>}
          {failed && <Button onClick={retryStartup}>Retry</Button>}
          {gitMissing && !failed && (
            <Button className="git-check-btn" aria-disabled={checking} onClick={check}>
              {checking ? 'Checking…' : 'Check again'}
            </Button>
          )}
        </div>
        {gitMissing && !failed && (
          <p className="git-check-status" role="status">{stillMissing ? GIT_STILL_MISSING : ''}</p>
        )}
      </div>
    </div>
  )
}
