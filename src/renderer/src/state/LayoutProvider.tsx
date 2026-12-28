import { createContext, useMemo } from 'react'
import type React from 'react'
import { useLayoutPrefs } from '../hooks/useLayoutPrefs'
import { useWindowSize } from '../hooks/useWindowSize'
import { fitPanes } from '../logic/pane-fit'
import { useRequiredContext } from './context'

type LayoutBundle = ReturnType<typeof useLayoutPrefs>

export type LayoutPrefs = Pick<
  LayoutBundle,
  | 'prefs'
  | 'setPrefs'
  | 'sidebarCollapsed'
  | 'branchesExpanded'
  | 'remoteBranchesExpanded'
  | 'tagsExpanded'
  | 'worktreesExpanded'
  | 'detailDock'
  | 'fileListView'
  | 'diffView'
  | 'diffWordWrap'
  | 'diffIgnoreWhitespace'
  | 'syntaxHighlighting'
  | 'mergeEditorLayout'
  | 'toggleDock'
  | 'toggleDiffView'
  | 'toggleSidebar'
  | 'toggleBranches'
  | 'toggleRemoteBranches'
  | 'toggleTags'
  | 'toggleWorktrees'
  | 'setThemePref'
  | 'setHistoryFilter'
  | 'setFileListView'
  | 'setDiffView'
  | 'setDiffWordWrap'
  | 'setDiffIgnoreWhitespace'
  | 'setSyntaxHighlighting'
  | 'setMergeEditorLayout'
>

export type LayoutActions = Pick<LayoutBundle, 'persistLayout' | 'hydrateFromPrefs'>

/** Sizes to show: the saved ones, cut to what fits the window (`fitPanes`). Setters take what the user picks. */
export type LayoutChromeDimensions = Pick<
  LayoutBundle,
  | 'sidebarWidth'
  | 'setSidebarWidth'
  | 'inspectorHeight'
  | 'setInspectorHeight'
  | 'detailWidth'
  | 'setDetailWidth'
> & {
  sidebarMaxWidth: number
  inspectorMaxHeight: number
  detailMaxWidth: number
}

export type LayoutHistoryColumns = Pick<
  LayoutBundle,
  | 'historyGraphColWidth'
  | 'setHistoryGraphColWidth'
  | 'historyDateColWidth'
  | 'setHistoryDateColWidth'
  | 'historyAuthorColWidth'
  | 'setHistoryAuthorColWidth'
> & {
  /** The window is too narrow for every column at its saved width (`fitHistoryColumns`). */
  narrowWindow: boolean
}

export type LayoutPaneFiles = Pick<
  LayoutBundle,
  | 'inspectorFilesWidth'
  | 'setInspectorFilesWidth'
  | 'changesFilesWidth'
  | 'setChangesFilesWidth'
  | 'commitMessageHeight'
  | 'setCommitMessageHeight'
  | 'commitBodyHeight'
  | 'setCommitBodyHeight'
> & {
  inspectorFilesMaxWidth: number
  changesFilesMaxWidth: number
}

/** Aggregate of every layout slice — prefer a narrower hook when possible. */
export type Layout = LayoutPrefs &
  LayoutActions &
  LayoutChromeDimensions &
  LayoutHistoryColumns &
  LayoutPaneFiles

const LayoutPrefsContext = createContext<LayoutPrefs | null>(null)
const LayoutActionsContext = createContext<LayoutActions | null>(null)
const LayoutChromeContext = createContext<LayoutChromeDimensions | null>(null)
const LayoutHistoryColumnsContext = createContext<LayoutHistoryColumns | null>(null)
const LayoutPaneFilesContext = createContext<LayoutPaneFiles | null>(null)

/** Preferences plus pane and column sizes. Changes while a splitter is dragged, so keep consumers light. */
export function LayoutProvider({ children }: { children: React.ReactNode }): React.JSX.Element {
  const layout = useLayoutPrefs()
  const { width: windowWidth, height: windowHeight } = useWindowSize()
  const fit = fitPanes({
    windowWidth,
    windowHeight,
    dock: layout.detailDock,
    sidebarCollapsed: layout.sidebarCollapsed,
    sidebarWidth: layout.sidebarWidth,
    detailWidth: layout.detailWidth,
    inspectorHeight: layout.inspectorHeight,
    inspectorFilesWidth: layout.inspectorFilesWidth,
    changesFilesWidth: layout.changesFilesWidth
  })
  const { narrow: narrowWindow } = fit
  // Plain numbers, so a slice changes only when a size it shows does.
  const { size: sidebarWidth, max: sidebarMaxWidth } = fit.sidebar
  const { size: inspectorHeight, max: inspectorMaxHeight } = fit.inspector
  const { size: detailWidth, max: detailMaxWidth } = fit.detail
  const { size: inspectorFilesWidth, max: inspectorFilesMaxWidth } = fit.inspectorFiles
  const { size: changesFilesWidth, max: changesFilesMaxWidth } = fit.changesFiles

  const prefs = useMemo<LayoutPrefs>(
    () => ({
      prefs: layout.prefs,
      setPrefs: layout.setPrefs,
      sidebarCollapsed: layout.sidebarCollapsed,
      branchesExpanded: layout.branchesExpanded,
      remoteBranchesExpanded: layout.remoteBranchesExpanded,
      tagsExpanded: layout.tagsExpanded,
      worktreesExpanded: layout.worktreesExpanded,
      detailDock: layout.detailDock,
      fileListView: layout.fileListView,
      diffView: layout.diffView,
      diffWordWrap: layout.diffWordWrap,
      diffIgnoreWhitespace: layout.diffIgnoreWhitespace,
      syntaxHighlighting: layout.syntaxHighlighting,
      mergeEditorLayout: layout.mergeEditorLayout,
      toggleDock: layout.toggleDock,
      toggleDiffView: layout.toggleDiffView,
      toggleSidebar: layout.toggleSidebar,
      toggleBranches: layout.toggleBranches,
      toggleRemoteBranches: layout.toggleRemoteBranches,
      toggleTags: layout.toggleTags,
      toggleWorktrees: layout.toggleWorktrees,
      setThemePref: layout.setThemePref,
      setHistoryFilter: layout.setHistoryFilter,
      setFileListView: layout.setFileListView,
      setDiffView: layout.setDiffView,
      setDiffWordWrap: layout.setDiffWordWrap,
      setDiffIgnoreWhitespace: layout.setDiffIgnoreWhitespace,
      setSyntaxHighlighting: layout.setSyntaxHighlighting,
      setMergeEditorLayout: layout.setMergeEditorLayout
    }),
    [
      layout.prefs,
      layout.setPrefs,
      layout.sidebarCollapsed,
      layout.branchesExpanded,
      layout.remoteBranchesExpanded,
      layout.tagsExpanded,
      layout.worktreesExpanded,
      layout.detailDock,
      layout.fileListView,
      layout.diffView,
      layout.diffWordWrap,
      layout.diffIgnoreWhitespace,
      layout.syntaxHighlighting,
      layout.mergeEditorLayout,
      layout.toggleDock,
      layout.toggleDiffView,
      layout.toggleSidebar,
      layout.toggleBranches,
      layout.toggleRemoteBranches,
      layout.toggleTags,
      layout.toggleWorktrees,
      layout.setThemePref,
      layout.setHistoryFilter,
      layout.setFileListView,
      layout.setDiffView,
      layout.setDiffWordWrap,
      layout.setDiffIgnoreWhitespace,
      layout.setSyntaxHighlighting,
      layout.setMergeEditorLayout
    ]
  )

  const actions = useMemo<LayoutActions>(
    () => ({
      persistLayout: layout.persistLayout,
      hydrateFromPrefs: layout.hydrateFromPrefs
    }),
    [layout.persistLayout, layout.hydrateFromPrefs]
  )

  const chrome = useMemo<LayoutChromeDimensions>(
    () => ({
      sidebarWidth,
      sidebarMaxWidth,
      setSidebarWidth: layout.setSidebarWidth,
      inspectorHeight,
      inspectorMaxHeight,
      setInspectorHeight: layout.setInspectorHeight,
      detailWidth,
      detailMaxWidth,
      setDetailWidth: layout.setDetailWidth
    }),
    [
      sidebarWidth,
      sidebarMaxWidth,
      layout.setSidebarWidth,
      inspectorHeight,
      inspectorMaxHeight,
      layout.setInspectorHeight,
      detailWidth,
      detailMaxWidth,
      layout.setDetailWidth
    ]
  )

  const historyColumns = useMemo<LayoutHistoryColumns>(
    () => ({
      narrowWindow,
      historyGraphColWidth: layout.historyGraphColWidth,
      setHistoryGraphColWidth: layout.setHistoryGraphColWidth,
      historyDateColWidth: layout.historyDateColWidth,
      setHistoryDateColWidth: layout.setHistoryDateColWidth,
      historyAuthorColWidth: layout.historyAuthorColWidth,
      setHistoryAuthorColWidth: layout.setHistoryAuthorColWidth
    }),
    [
      narrowWindow,
      layout.historyGraphColWidth,
      layout.setHistoryGraphColWidth,
      layout.historyDateColWidth,
      layout.setHistoryDateColWidth,
      layout.historyAuthorColWidth,
      layout.setHistoryAuthorColWidth
    ]
  )

  const paneFiles = useMemo<LayoutPaneFiles>(
    () => ({
      inspectorFilesWidth,
      inspectorFilesMaxWidth,
      setInspectorFilesWidth: layout.setInspectorFilesWidth,
      changesFilesWidth,
      changesFilesMaxWidth,
      setChangesFilesWidth: layout.setChangesFilesWidth,
      commitMessageHeight: layout.commitMessageHeight,
      setCommitMessageHeight: layout.setCommitMessageHeight,
      commitBodyHeight: layout.commitBodyHeight,
      setCommitBodyHeight: layout.setCommitBodyHeight
    }),
    [
      inspectorFilesWidth,
      inspectorFilesMaxWidth,
      layout.setInspectorFilesWidth,
      changesFilesWidth,
      changesFilesMaxWidth,
      layout.setChangesFilesWidth,
      layout.commitMessageHeight,
      layout.setCommitMessageHeight,
      layout.commitBodyHeight,
      layout.setCommitBodyHeight
    ]
  )

  return (
    <LayoutActionsContext.Provider value={actions}>
      <LayoutPrefsContext.Provider value={prefs}>
        <LayoutChromeContext.Provider value={chrome}>
          <LayoutHistoryColumnsContext.Provider value={historyColumns}>
            <LayoutPaneFilesContext.Provider value={paneFiles}>{children}</LayoutPaneFilesContext.Provider>
          </LayoutHistoryColumnsContext.Provider>
        </LayoutChromeContext.Provider>
      </LayoutPrefsContext.Provider>
    </LayoutActionsContext.Provider>
  )
}

export const useLayoutPrefsState = (): LayoutPrefs =>
  useRequiredContext(LayoutPrefsContext, 'useLayoutPrefsState')

export const useLayoutActions = (): LayoutActions =>
  useRequiredContext(LayoutActionsContext, 'useLayoutActions')

export const useLayoutChrome = (): LayoutChromeDimensions =>
  useRequiredContext(LayoutChromeContext, 'useLayoutChrome')

export const useLayoutHistoryColumns = (): LayoutHistoryColumns =>
  useRequiredContext(LayoutHistoryColumnsContext, 'useLayoutHistoryColumns')

export const useLayoutPaneFiles = (): LayoutPaneFiles =>
  useRequiredContext(LayoutPaneFilesContext, 'useLayoutPaneFiles')

/** Every layout slice. Prefer a narrower layout hook when possible. */
export function useLayout(): Layout {
  const prefs = useLayoutPrefsState()
  const actions = useLayoutActions()
  const chrome = useLayoutChrome()
  const historyColumns = useLayoutHistoryColumns()
  const paneFiles = useLayoutPaneFiles()
  return useMemo(
    () => ({ ...prefs, ...actions, ...chrome, ...historyColumns, ...paneFiles }),
    [prefs, actions, chrome, historyColumns, paneFiles]
  )
}
