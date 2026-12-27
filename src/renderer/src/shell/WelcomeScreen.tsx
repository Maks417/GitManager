import type React from 'react'
import { Download, ExternalLink, FolderPlus, Link, Plus, RefreshCw } from 'lucide-react'
import { useExternalTools } from '../hooks/useExternalTools'
import { GIT_STILL_MISSING } from '../lib/copy'
import { GIT_DOWNLOAD_URL } from '../lib/git-install'
import { Button } from '../components/ui'
import { useDialogActions } from '../state/DialogsProvider'
import { useGitActions } from '../state/GitActionsProvider'
import { useSession } from '../state/RepoSessionProvider'
import { ErrorQueue } from './ErrorQueue'
import { StickyNotices } from './StickyNotices'
import { useGitCheck } from './useGitCheck'

export function WelcomeScreen(): React.JSX.Element {
  const { gitMissing } = useSession()
  const { addRepo, openClone, openNewRepo } = useGitActions()
  const { openDialog } = useDialogActions()
  const { openLink } = useExternalTools()
  const { checking, stillMissing, check } = useGitCheck()

  return (
    <div className="welcome">
      <StickyNotices />
      <ErrorQueue />
      <div className="welcome-card">
        <h1 className="welcome-brand">Git Manager</h1>
        <p className="welcome-kicker">History-first Git for the desktop</p>
        {gitMissing ? (
          <p className="muted welcome-hint">
            Git Manager needs the Git command-line tools on this computer. Install Git, check
            again, then add or clone a repository.
          </p>
        ) : (
          <p className="muted welcome-hint">
            Use <strong>File → New Repository</strong>, <strong>Add Local Repository</strong> or{' '}
            <strong>Clone Repository</strong>, or the buttons below. History graph is the main view once a
            repo is open.
          </p>
        )}
        <div className="welcome-actions">
          {gitMissing ? (
            <>
              <Button
                variant="primary"
                icon={<ExternalLink size={16} strokeWidth={1.75} />}
                hint="Open the official Git download page"
                title="Open the official Git download page"
                onClick={() => openLink(GIT_DOWNLOAD_URL)}
              >
                Install Git
              </Button>
              <Button
                className="git-check-btn"
                icon={<RefreshCw size={16} strokeWidth={1.75} />}
                hint="Look for Git again after installing it"
                title="Look for Git again after installing it"
                aria-disabled={checking}
                onClick={check}
              >
                {checking ? 'Checking…' : 'Check again'}
              </Button>
              <p className="git-check-status" role="status">{stillMissing ? GIT_STILL_MISSING : ''}</p>
            </>
          ) : null}
          <Button
            variant={gitMissing ? 'default' : 'primary'}
            icon={<FolderPlus size={16} strokeWidth={1.75} />}
            hint={gitMissing ? 'Install Git first' : 'Add a local Git repository'}
            title={gitMissing ? 'Install Git first' : 'Add a local Git repository'}
            disabled={gitMissing}
            onClick={() => void addRepo()}
          >
            Add local repository
          </Button>
          <Button
            icon={<Plus size={16} strokeWidth={1.75} />}
            hint={gitMissing ? 'Install Git first' : 'Create a new, empty repository'}
            title={gitMissing ? 'Install Git first' : 'Create a new, empty repository'}
            disabled={gitMissing}
            onClick={openNewRepo}
          >
            New repository
          </Button>
          <Button
            icon={<Download size={16} strokeWidth={1.75} />}
            hint={gitMissing ? 'Install Git first' : 'Clone a repository from a URL'}
            title={gitMissing ? 'Install Git first' : 'Clone a repository from a URL'}
            disabled={gitMissing}
            onClick={openClone}
          >
            Clone repository
          </Button>
          <Button
            icon={<Link size={16} strokeWidth={1.75} />}
            hint="Connect GitHub, GitLab, or Bitbucket"
            title="Connect GitHub, GitLab, or Bitbucket"
            onClick={() => openDialog('accounts')}
          >
            Connect GitHub / GitLab / Bitbucket
          </Button>
        </div>
        <ul className="welcome-steps muted">
          <li>Create a repository, or add or clone one from disk or a remote host</li>
          <li>Browse the commit graph, search history, inspect diffs</li>
          <li>Stage, commit, fetch, pull, push, and resolve merges</li>
        </ul>
      </div>
    </div>
  )
}
