import { useCallback, useEffect, useState, type Dispatch, type SetStateAction } from 'react'
import type { AppPreferences } from '@shared/ipc'
import { LAYOUT_DEFAULTS } from '@shared/layout-defaults'
import type { ThemePreference } from '@shared/theme'
import { toErrorMessage } from '../lib/errors'
import { resolveAndApplyTheme } from '../lib/theme'
import { appErrorSource } from '../logic/error-queue'
import { useAppStatusActions } from '../state/AppStatusProvider'

export function useLayoutPrefs(): {
  prefs: AppPreferences | null
  setPrefs: Dispatch<SetStateAction<AppPreferences | null>>
  sidebarWidth: number
  setSidebarWidth: (w: number) => void
  inspectorHeight: number
  setInspectorHeight: (h: number) => void
  detailWidth: number
  setDetailWidth: (w: number) => void
  inspectorFilesWidth: number
  setInspectorFilesWidth: (w: number) => void
  changesFilesWidth: number
  setChangesFilesWidth: (w: number) => void
  commitMessageHeight: number
  setCommitMessageHeight: (h: number) => void
  commitBodyHeight: number
  setCommitBodyHeight: (h: number) => void
  historyGraphColWidth: number
  setHistoryGraphColWidth: (w: number) => void
  historyDateColWidth: number
  setHistoryDateColWidth: (w: number) => void
  historyAuthorColWidth: number
  setHistoryAuthorColWidth: (w: number) => void
  sidebarCollapsed: boolean
  branchesExpanded: boolean
  remoteBranchesExpanded: boolean
  tagsExpanded: boolean
  worktreesExpanded: boolean
  detailDock: 'right' | 'bottom'
  fileListView: AppPreferences['fileListView']
  diffView: AppPreferences['diffView']
  diffWordWrap: boolean
  diffIgnoreWhitespace: boolean
  syntaxHighlighting: boolean
  mergeEditorLayout: AppPreferences['mergeEditorLayout']
  persistLayout: (partial: Partial<AppPreferences>) => void
  hydrateFromPrefs: (p: AppPreferences) => void
  toggleDock: () => void
  toggleDiffView: () => void
  toggleSidebar: () => void
  toggleBranches: () => void
  toggleRemoteBranches: () => void
  toggleTags: () => void
  toggleWorktrees: () => void
  setThemePref: (theme: ThemePreference) => void
  setHistoryFilter: (historyFilter: AppPreferences['historyFilter']) => void
  setFileListView: (view: AppPreferences['fileListView']) => void
  setDiffView: (diffView: AppPreferences['diffView']) => void
  setDiffWordWrap: (enabled: boolean) => void
  setDiffIgnoreWhitespace: (enabled: boolean) => void
  setSyntaxHighlighting: (enabled: boolean) => void
  setMergeEditorLayout: (layout: AppPreferences['mergeEditorLayout']) => void
} {
  const { setError } = useAppStatusActions()
  const [prefs, setPrefs] = useState<AppPreferences | null>(null)
  const [sidebarWidth, setSidebarWidth] = useState<number>(LAYOUT_DEFAULTS.sidebarWidth)
  const [inspectorHeight, setInspectorHeight] = useState<number>(LAYOUT_DEFAULTS.inspectorHeight)
  const [detailWidth, setDetailWidth] = useState<number>(LAYOUT_DEFAULTS.detailWidth)
  const [inspectorFilesWidth, setInspectorFilesWidth] = useState<number>(
    LAYOUT_DEFAULTS.inspectorFilesWidth
  )
  const [changesFilesWidth, setChangesFilesWidth] = useState<number>(
    LAYOUT_DEFAULTS.changesFilesWidth
  )
  const [commitMessageHeight, setCommitMessageHeight] = useState<number>(
    LAYOUT_DEFAULTS.commitMessageHeight
  )
  const [commitBodyHeight, setCommitBodyHeight] = useState<number>(LAYOUT_DEFAULTS.commitBodyHeight)
  const [historyGraphColWidth, setHistoryGraphColWidth] = useState<number>(
    LAYOUT_DEFAULTS.historyGraphColWidth
  )
  const [historyDateColWidth, setHistoryDateColWidth] = useState<number>(
    LAYOUT_DEFAULTS.historyDateColWidth
  )
  const [historyAuthorColWidth, setHistoryAuthorColWidth] = useState<number>(
    LAYOUT_DEFAULTS.historyAuthorColWidth
  )

  const sidebarCollapsed = Boolean(prefs?.sidebarCollapsed)
  const branchesExpanded = prefs?.branchesExpanded !== false
  const remoteBranchesExpanded = Boolean(prefs?.remoteBranchesExpanded)
  const tagsExpanded = Boolean(prefs?.tagsExpanded)
  const worktreesExpanded = Boolean(prefs?.worktreesExpanded)
  const detailDock = prefs?.detailDock === 'right' ? 'right' : 'bottom'
  const fileListView = prefs?.fileListView === 'tree' ? 'tree' : 'list'
  const diffView = prefs?.diffView === 'side-by-side' ? 'side-by-side' : 'inline'
  const diffWordWrap = Boolean(prefs?.diffWordWrap)
  const diffIgnoreWhitespace = Boolean(prefs?.diffIgnoreWhitespace)
  const syntaxHighlighting = prefs?.syntaxHighlighting !== false
  const mergeEditorLayout = prefs?.mergeEditorLayout === 'stacked' ? 'stacked' : 'columns'

  /** Something the user just chose: when it cannot be saved it does not change, so the banner says why. */
  const save = useCallback(
    (partial: Partial<AppPreferences>, then?: (saved: AppPreferences) => void): void => {
      const source = appErrorSource('preferences')
      window.gitManager.prefs.set(partial).then(
        (saved) => {
          setPrefs(saved)
          then?.(saved)
          setError(null, source)
        },
        (err: unknown) => setError(toErrorMessage(err), source)
      )
    },
    [setError]
  )

  /** Pane and column sizes. They apply anyway, so a failed save only goes to the log (lib/error-reporting). */
  const persistLayout = useCallback((partial: Partial<AppPreferences>): void => {
    void window.gitManager.prefs.set(partial).then(setPrefs)
  }, [])

  const hydrateFromPrefs = useCallback((p: AppPreferences): void => {
    setPrefs(p)
    setSidebarWidth(p.sidebarWidth)
    setInspectorHeight(p.inspectorHeight)
    setDetailWidth(p.detailWidth)
    setInspectorFilesWidth(p.inspectorFilesWidth)
    setChangesFilesWidth(p.changesFilesWidth)
    setCommitMessageHeight(p.commitMessageHeight)
    setCommitBodyHeight(p.commitBodyHeight)
    setHistoryGraphColWidth(p.historyGraphColWidth)
    setHistoryDateColWidth(p.historyDateColWidth)
    setHistoryAuthorColWidth(p.historyAuthorColWidth)
    resolveAndApplyTheme(p.theme)
  }, [])

  const themePref = prefs?.theme
  useEffect(() => {
    if (!themePref) return
    resolveAndApplyTheme(themePref)
    if (themePref !== 'system') return
    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    const onChange = (): void => {
      resolveAndApplyTheme('system')
    }
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [themePref])

  const toggleDock = useCallback((): void => {
    save({ detailDock: detailDock === 'right' ? 'bottom' : 'right' })
  }, [save, detailDock])

  const toggleDiffView = useCallback((): void => {
    save({ diffView: diffView === 'side-by-side' ? 'inline' : 'side-by-side' })
  }, [save, diffView])

  const toggleSidebar = useCallback((): void => {
    save({ sidebarCollapsed: !sidebarCollapsed })
  }, [save, sidebarCollapsed])

  const toggleBranches = useCallback((): void => {
    save({ branchesExpanded: !branchesExpanded })
  }, [save, branchesExpanded])

  const toggleRemoteBranches = useCallback((): void => {
    save({ remoteBranchesExpanded: !remoteBranchesExpanded })
  }, [save, remoteBranchesExpanded])

  const toggleTags = useCallback((): void => {
    save({ tagsExpanded: !tagsExpanded })
  }, [save, tagsExpanded])

  const toggleWorktrees = useCallback((): void => {
    save({ worktreesExpanded: !worktreesExpanded })
  }, [save, worktreesExpanded])

  const setThemePref = useCallback((theme: ThemePreference): void => {
    save({ theme }, (saved) => resolveAndApplyTheme(saved.theme))
  }, [save])

  const setHistoryFilter = useCallback((historyFilter: AppPreferences['historyFilter']): void => {
    save({ historyFilter })
  }, [save])

  const setFileListView = useCallback((view: AppPreferences['fileListView']): void => {
    save({ fileListView: view })
  }, [save])

  const setDiffView = useCallback((view: AppPreferences['diffView']): void => {
    save({ diffView: view })
  }, [save])

  const setDiffWordWrap = useCallback((enabled: boolean): void => {
    save({ diffWordWrap: enabled })
  }, [save])

  const setDiffIgnoreWhitespace = useCallback((enabled: boolean): void => {
    save({ diffIgnoreWhitespace: enabled })
  }, [save])

  const setSyntaxHighlighting = useCallback((enabled: boolean): void => {
    save({ syntaxHighlighting: enabled })
  }, [save])

  const setMergeEditorLayout = useCallback((layout: AppPreferences['mergeEditorLayout']): void => {
    save({ mergeEditorLayout: layout })
  }, [save])

  return {
    prefs,
    setPrefs,
    sidebarWidth,
    setSidebarWidth,
    inspectorHeight,
    setInspectorHeight,
    detailWidth,
    setDetailWidth,
    inspectorFilesWidth,
    setInspectorFilesWidth,
    changesFilesWidth,
    setChangesFilesWidth,
    commitMessageHeight,
    setCommitMessageHeight,
    commitBodyHeight,
    setCommitBodyHeight,
    historyGraphColWidth,
    setHistoryGraphColWidth,
    historyDateColWidth,
    setHistoryDateColWidth,
    historyAuthorColWidth,
    setHistoryAuthorColWidth,
    sidebarCollapsed,
    branchesExpanded,
    remoteBranchesExpanded,
    tagsExpanded,
    worktreesExpanded,
    detailDock,
    fileListView,
    diffView,
    diffWordWrap,
    diffIgnoreWhitespace,
    syntaxHighlighting,
    mergeEditorLayout,
    persistLayout,
    hydrateFromPrefs,
    toggleDock,
    toggleDiffView,
    toggleSidebar,
    toggleBranches,
    toggleRemoteBranches,
    toggleTags,
    toggleWorktrees,
    setThemePref,
    setHistoryFilter,
    setFileListView,
    setDiffView,
    setDiffWordWrap,
    setDiffIgnoreWhitespace,
    setSyntaxHighlighting,
    setMergeEditorLayout
  }
}
