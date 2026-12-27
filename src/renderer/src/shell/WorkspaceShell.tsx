import type React from 'react'
import { PanelBottom, PanelRight } from 'lucide-react'
import { Splitter } from '../components/Splitter'
import { ErrorBoundary, IconButton } from '../components/ui'
import { WorkingTreeDetailPane } from '../features/changes/WorkingTreeDetailPane'
import { CommitDetailPane } from '../features/commit-detail/CommitDetailPane'
import { HistoryGraph } from '../features/history-graph/HistoryGraph'
import {
  DETAIL_MIN,
  INSPECTOR_MIN,
  SIDEBAR_COLLAPSED,
  SIDEBAR_MIN
} from '../logic/pane-fit'
import { useAppStatus } from '../state/AppStatusProvider'
import {
  useLayoutActions,
  useLayoutChrome,
  useLayoutPrefsState
} from '../state/LayoutProvider'
import { useRemoteOp } from '../state/GitActionsProvider'
import { useActiveRepo } from '../state/RepoSessionProvider'
import { useSelectionCore } from '../state/SelectionProvider'
import { ErrorQueue } from './ErrorQueue'
import { RepoSidebar } from './RepoSidebar'
import { LongRunningNotice } from './LongRunningNotice'
import { StickyNotices } from './StickyNotices'
import { WatchNotice } from './WatchNotice'

/**
 * Sidebar, history or changes, and the commit inspector of the active repository. The panes take no
 * props and are memoized, so a splitter drag or a refresh that re-renders this shell skips them.
 */
export function WorkspaceShell(): React.JSX.Element {
  const { busy } = useAppStatus()
  // Fetch, pull and push show their own progress and Cancel.
  const remoteOp = useRemoteOp()
  const activeRepo = useActiveRepo()
  const longRunning = <LongRunningNotice busy={busy && !remoteOp} repoPath={activeRepo.path} />
  const { viewMode, selection } = useSelectionCore()
  const { detailDock, sidebarCollapsed, toggleDock } = useLayoutPrefsState()
  const { persistLayout } = useLayoutActions()
  const {
    sidebarWidth,
    sidebarMaxWidth,
    setSidebarWidth,
    inspectorHeight,
    inspectorMaxHeight,
    setInspectorHeight,
    detailWidth,
    detailMaxWidth,
    setDetailWidth
  } = useLayoutChrome()

  const showInspector = viewMode === 'history' && selection?.kind === 'commit'

  const workspaceClass = [
    'workspace',
    viewMode === 'history' ? 'mode-history' : 'mode-changes',
    viewMode === 'history' && detailDock === 'bottom' ? 'dock-bottom' : '',
    viewMode === 'history' && detailDock === 'right' ? 'dock-right' : '',
    !showInspector && viewMode === 'history' ? 'no-inspector' : '',
    sidebarCollapsed ? 'nav-collapsed' : ''
  ]
    .filter(Boolean)
    .join(' ')

  return (
    <div
      className={workspaceClass}
      style={
        {
          '--sidebar-width': `${sidebarCollapsed ? SIDEBAR_COLLAPSED : sidebarWidth}px`,
          '--inspector-height': `${inspectorHeight}px`,
          '--detail-width': `${detailWidth}px`
        } as React.CSSProperties
      }
    >
      <ErrorBoundary area="sidebar" className="sidebar">
        <RepoSidebar />
      </ErrorBoundary>

      <Splitter
        axis="x"
        className="splitter-sidebar"
        value={sidebarWidth}
        min={SIDEBAR_MIN}
        max={sidebarMaxWidth}
        disabled={sidebarCollapsed}
        onChange={setSidebarWidth}
        onChangeEnd={(w) => persistLayout({ sidebarWidth: w })}
        title="Resize sidebar"
      />

      {viewMode === 'history' ? (
        <>
          <section className="history-pane" data-pane="main">
            <ErrorBoundary area="history" resetKey={activeRepo.path}>
              <StickyNotices />
              <ErrorQueue />
              {longRunning}
              <WatchNotice />
              <HistoryGraph />
            </ErrorBoundary>
          </section>
          {showInspector && (
            <section className="detail-pane" data-pane="inspector">
              <div className="inspector-chrome">
                <span className="muted">Inspector</span>
                <IconButton
                  label={detailDock === 'right' ? 'Dock inspector bottom' : 'Dock inspector right'}
                  onClick={toggleDock}
                >
                  {detailDock === 'right' ? (
                    <PanelBottom size={16} strokeWidth={1.75} />
                  ) : (
                    <PanelRight size={16} strokeWidth={1.75} />
                  )}
                </IconButton>
              </div>
              <ErrorBoundary area="inspector" resetKey={`${activeRepo.path}\n${selection.sha}`}>
                <CommitDetailPane />
              </ErrorBoundary>
            </section>
          )}
          {showInspector && detailDock === 'bottom' && (
            <Splitter
              axis="y"
              className="splitter-inspector-y"
              value={inspectorHeight}
              min={INSPECTOR_MIN}
              max={inspectorMaxHeight}
              reverse
              onChange={setInspectorHeight}
              onChangeEnd={(h) => persistLayout({ inspectorHeight: h })}
              title="Resize inspector"
            />
          )}
          {showInspector && detailDock === 'right' && (
            <Splitter
              axis="x"
              className="splitter-detail-x"
              value={detailWidth}
              min={DETAIL_MIN}
              max={detailMaxWidth}
              reverse
              onChange={setDetailWidth}
              onChangeEnd={(w) => persistLayout({ detailWidth: w })}
              title="Resize inspector"
            />
          )}
        </>
      ) : (
        <section className="changes-pane" data-pane="main">
          <ErrorBoundary area="changes" resetKey={activeRepo.path}>
            <StickyNotices />
            <ErrorQueue />
            {longRunning}
            <WatchNotice />
            {/* Each repository restores its own saved draft; file selection stays local to this view. */}
            <WorkingTreeDetailPane key={activeRepo.path} />
          </ErrorBoundary>
        </section>
      )}
    </div>
  )
}
