import { memo, useCallback, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type React from 'react'
import { GitBranch, Locate, X } from 'lucide-react'
import type { Commit } from '@shared/ipc'
import { ColumnResizeHandle } from '../../components/ColumnResizeHandle'
import { Button, IconButton, isMenuKey, menuPointFor } from '../../components/ui'
import { historyBranchScope, historyCountText, searchWithoutBranches } from '../../logic/history-scope'
import {
  AUTHOR_COL_MIN,
  DATE_COL_MIN,
  fitHistoryColumns
} from '../../logic/history-columns'
import { nextListIndex } from '../../logic/list-nav'
import { virtualWindow } from '../../logic/virtual-window'
import { useAppStatus } from '../../state/AppStatusProvider'
import { useCommitMenu } from '../../state/CommitMenuProvider'
import { useDialogActions } from '../../state/DialogsProvider'
import { useHistoryActions, useHistoryState } from '../../state/HistoryProvider'
import { useLayoutActions, useLayoutHistoryColumns, useLayoutPrefsState } from '../../state/LayoutProvider'
import { useSession } from '../../state/RepoSessionProvider'
import { useSelectionCore } from '../../state/SelectionProvider'
import { useWorkingTreeActions } from '../../state/WorkingTreeProvider'
import { commitRowId, HistoryRow } from './HistoryRow'

const ROW_HEIGHT = 34
const OVERSCAN = 12
/** Moving the selection this close to the end of the loaded commits loads the next page. */
const LOAD_MORE_WITHIN = 20

export const HistoryGraph = memo(function HistoryGraph(): React.JSX.Element {
  const { busy } = useAppStatus()
  const {
    commits,
    graphBySha,
    maxLane,
    headSha,
    nextCursor,
    historyLoadingMore: loadingMore,
    appliedSearch,
    branchFilter,
    notice,
    revealRequest
  } = useHistoryState()
  const { loadMoreHistory, revealCommit, finishReveal, setSearch, submitSearch } = useHistoryActions()
  const { activeRepo, currentBranch } = useSession()
  const { selectedSha } = useSelectionCore()
  const { selectCommit } = useWorkingTreeActions()
  const { openCommitMenu } = useCommitMenu()
  const { openDialog } = useDialogActions()
  // Column widths live in the layout state, which a drag updates live and saves when it ends.
  const { prefs, setHistoryFilter } = useLayoutPrefsState()
  const { persistLayout } = useLayoutActions()
  const {
    narrowWindow,
    historyGraphColWidth: graphW,
    historyDateColWidth: dateW,
    historyAuthorColWidth: authorW,
    setHistoryGraphColWidth,
    setHistoryDateColWidth,
    setHistoryAuthorColWidth
  } = useLayoutHistoryColumns()
  const filter = prefs?.historyFilter || 'all'
  const hasMore = Boolean(nextCursor)
  const scope = historyBranchScope({
    appliedSearch,
    branchFilter,
    historyFilter: filter,
    currentBranch: activeRepo?.currentBranch ?? null
  })
  const countText = busy && !loadingMore ? 'Loading…' : historyCountText(commits.length, hasMore, appliedSearch)

  const listRef = useRef<HTMLDivElement>(null)
  const scrollTopRef = useRef(0)
  const scrollRafRef = useRef(0)
  const [viewportH, setViewportH] = useState(400)
  const [listWidth, setListWidth] = useState(0)
  const [windowRange, setWindowRange] = useState(() => virtualWindow(0, 400, 0, ROW_HEIGHT, OVERSCAN))

  const syncWindow = useCallback((scrollTop: number, height: number, totalRows: number): void => {
    const next = virtualWindow(scrollTop, height, totalRows, ROW_HEIGHT, OVERSCAN)
    setWindowRange((prev) =>
      prev.startIndex === next.startIndex && prev.endIndex === next.endIndex ? prev : next
    )
  }, [])

  // Layout effects: the rows of a new list (or of the list shown again) are in place before the first paint,
  // which otherwise shows an empty body for a frame.
  useLayoutEffect(() => {
    const el = listRef.current
    if (!el) return
    const measure = (): void => {
      const height = el.clientHeight
      setViewportH(height)
      setListWidth(el.clientWidth)
      syncWindow(scrollTopRef.current, height, commits.length)
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [commits.length, syncWindow])

  useLayoutEffect(() => {
    syncWindow(scrollTopRef.current, viewportH, commits.length)
  }, [commits.length, viewportH, syncWindow])

  // Commits that come in above the rows in view push them down: scroll along, so that a fetch or refresh leaves the
  // user's place alone. At the very top the new commits show.
  const listId = `${activeRepo?.path ?? ''}\n${filter}\n${appliedSearch}`
  const placeRef = useRef({ listId, commits })
  useLayoutEffect(() => {
    const before = placeRef.current
    placeRef.current = { listId, commits }
    const el = listRef.current
    if (!el || before.listId !== listId || before.commits === commits || scrollTopRef.current <= 0) return
    const first = Math.floor(scrollTopRef.current / ROW_HEIGHT)
    // The first row in view that is still there.
    for (const [offset, { sha }] of before.commits.slice(first, first + Math.ceil(viewportH / ROW_HEIGHT)).entries()) {
      const index = commits.findIndex((c) => c.sha === sha)
      if (index < 0) continue
      const moved = index - (first + offset)
      if (moved === 0) return
      el.scrollTop = scrollTopRef.current + moved * ROW_HEIGHT
      scrollTopRef.current = el.scrollTop
      syncWindow(el.scrollTop, viewportH, commits.length)
      return
    }
  }, [listId, commits, viewportH, syncWindow])

  useEffect(() => {
    return () => {
      if (scrollRafRef.current) cancelAnimationFrame(scrollRafRef.current)
    }
  }, [])

  const selectedIndex = useMemo(
    () => (selectedSha ? commits.findIndex((c) => c.sha === selectedSha) : -1),
    [commits, selectedSha]
  )

  /** Scroll row `index` into view: to the middle for a jump, just inside the edge for a step. */
  const scrollRowIntoView = useCallback((index: number, align: 'center' | 'nearest'): void => {
    const el = listRef.current
    if (!el) return
    // Rows start below the sticky column header, which also covers the top of the scrolled view.
    const headerHeight = el.querySelector<HTMLElement>('.history-virtual-body')?.offsetTop ?? 0
    const rowTop = headerHeight + index * ROW_HEIGHT
    if (align === 'center') {
      el.scrollTop = Math.max(0, rowTop + ROW_HEIGHT / 2 - (headerHeight + el.clientHeight) / 2)
    } else if (rowTop < el.scrollTop + headerHeight) {
      el.scrollTop = rowTop - headerHeight
    } else if (rowTop + ROW_HEIGHT > el.scrollTop + el.clientHeight) {
      el.scrollTop = rowTop + ROW_HEIGHT - el.clientHeight
    }
  }, [])

  // Back from Changes the list mounts again at its top; the commit still selected is scrolled to instead.
  const showSelectedOnMount = useEffectEvent((): void => {
    const el = listRef.current
    if (!el || selectedIndex < 0) return
    scrollRowIntoView(selectedIndex, 'center')
    scrollTopRef.current = el.scrollTop
    syncWindow(el.scrollTop, el.clientHeight, commits.length)
  })
  useLayoutEffect(() => {
    showSelectedOnMount()
  }, [])

  // Scroll a jumped-to commit to the middle of the list once it is loaded.
  useEffect(() => {
    if (!revealRequest) return
    const index = commits.findIndex((c) => c.sha === revealRequest.sha)
    if (index < 0) return
    scrollRowIntoView(index, 'center')
    finishReveal(revealRequest.seq)
  }, [revealRequest, commits, finishReveal, scrollRowIntoView])

  const autoGraphMin = Math.max(80, (maxLane + 2) * 14)
  const {
    graph: graphWidth,
    showDate,
    showAuthor,
    graphMax,
    dateMax,
    authorMax,
    template: cols
  } = fitHistoryColumns({
    listWidth,
    narrow: narrowWindow,
    graph: graphW,
    graphMin: autoGraphMin,
    date: dateW,
    author: authorW
  })

  const commitWidths = (partial: {
    historyGraphColWidth?: number
    historyDateColWidth?: number
    historyAuthorColWidth?: number
  }): void => {
    persistLayout({
      historyGraphColWidth: partial.historyGraphColWidth ?? graphW,
      historyDateColWidth: partial.historyDateColWidth ?? dateW,
      historyAuthorColWidth: partial.historyAuthorColWidth ?? authorW
    })
  }

  const totalRows = commits.length
  const { startIndex, endIndex, offsetY } = windowRange
  // Only a rendered row can be the active descendant.
  const activeRowId =
    selectedIndex >= startIndex && selectedIndex < endIndex ? commitRowId(commits[selectedIndex]!.sha) : undefined

  const maybeLoadMore = useCallback(
    (target: HTMLDivElement): void => {
      if (!hasMore || loadingMore) return
      const remaining = target.scrollHeight - target.scrollTop - target.clientHeight
      if (remaining < ROW_HEIGHT * 8) void loadMoreHistory()
    },
    [hasMore, loadMoreHistory, loadingMore]
  )

  // Scrolling is what loads more, so a list left at its end while a load was not allowed (busy, a page
  // already loading, a refresh that replaced the list) would stay short until scrolled up and down again.
  useEffect(() => {
    const el = listRef.current
    if (el) maybeLoadMore(el)
  }, [maybeLoadMore, commits.length])

  const onScroll = useCallback(
    (e: React.UIEvent<HTMLDivElement>) => {
      const target = e.currentTarget
      scrollTopRef.current = target.scrollTop
      maybeLoadMore(target)
      if (scrollRafRef.current) return
      scrollRafRef.current = requestAnimationFrame(() => {
        scrollRafRef.current = 0
        syncWindow(scrollTopRef.current, target.clientHeight, commits.length)
      })
    },
    [commits.length, maybeLoadMore, syncWindow]
  )

  const onOpenMenu = useCallback(
    (commit: Commit, point: { x: number; y: number }): void => {
      openCommitMenu(commit, point)
    },
    [openCommitMenu]
  )

  const removeBranchScope = (): void => {
    if (scope?.kind === 'current') {
      setHistoryFilter('all')
    } else {
      const rest = searchWithoutBranches(appliedSearch)
      setSearch(rest)
      submitSearch(rest)
    }
    // The button goes away with the limit; the list takes over its focus.
    listRef.current?.focus()
  }

  const onListKeyDown = (e: React.KeyboardEvent<HTMLDivElement>): void => {
    // Keys pressed on a column resize handle are the handle's.
    if (e.target !== e.currentTarget) return
    if (isMenuKey(e)) {
      const commit = commits[selectedIndex]
      const row = commit && document.getElementById(commitRowId(commit.sha))
      if (!commit || !row) return
      e.preventDefault()
      openCommitMenu(commit, menuPointFor(row))
      return
    }
    if (e.key === 'Enter') {
      const files = document.querySelector<HTMLElement>('.inspector-files')
      if (selectedIndex < 0 || !files) return
      e.preventDefault()
      files.focus()
      return
    }
    const pageSize = Math.max(1, Math.floor(viewportH / ROW_HEIGHT) - 1)
    const next = nextListIndex(e.key, selectedIndex, commits.length, { pageSize })
    if (next === null) return
    e.preventDefault()
    selectCommit(commits[next]!.sha)
    scrollRowIntoView(next, 'nearest')
    if (hasMore && !loadingMore && commits.length - next <= LOAD_MORE_WITHIN) void loadMoreHistory()
  }

  return (
    <div className="history-graph-root">
      <div className="history-filters">
        <strong>History</strong>
        <span className="muted cell-ellipsis history-count" title={countText}>
          {countText}
        </span>
        {scope && (
          <span className="history-branch-chip" title={scope.title}>
            <GitBranch size={12} strokeWidth={1.75} aria-hidden="true" />
            <span className="cell-ellipsis">On {scope.label}</span>
            <IconButton
              label={`Stop showing only ${scope.label}`}
              hint="Remove branch filter"
              onClick={removeBranchScope}
            >
              <X size={12} strokeWidth={2} />
            </IconButton>
          </span>
        )}
        {notice && commits.length > 0 && (
          <span className="cell-ellipsis history-notice" role="status" title={notice}>
            {notice}
          </span>
        )}
        <div className="spacer" />
        <Button disabled={busy || !headSha} onClick={() => openDialog('compare')}>Compare</Button>
        <Button disabled={busy} onClick={() => openDialog('recovery')}>Recovery</Button>
        <select
          value={filter}
          onChange={(e) => setHistoryFilter(e.target.value as 'all' | 'current')}
          title={branchFilter ? 'Not applied while the search names branches' : undefined}
        >
          <option value="all">All branches</option>
          <option value="current">Current branch</option>
        </select>
        <Button
          icon={<Locate size={16} strokeWidth={1.75} />}
          hint="Jump to HEAD commit"
          title="Jump to HEAD commit"
          disabled={!headSha}
          onClick={() => {
            if (headSha) void revealCommit(headSha, currentBranch?.name)
          }}
        >
          Jump to HEAD
        </Button>
      </div>
      <div
        className="history-table"
        ref={listRef}
        onScroll={onScroll}
        role="listbox"
        aria-label="Commits"
        tabIndex={0}
        aria-activedescendant={activeRowId}
        onKeyDown={onListKeyDown}
        data-pane-focus
      >
        <div className="history-header" role="presentation" style={{ gridTemplateColumns: cols }}>
          <div className="history-col">
            Graph
            <ColumnResizeHandle
              value={graphWidth}
              min={autoGraphMin}
              max={graphMax}
              onChange={setHistoryGraphColWidth}
              onChangeEnd={(w) => commitWidths({ historyGraphColWidth: w })}
              title="Resize graph column"
            />
          </div>
          <div className="history-col">
            Description
            {showDate && (
              <ColumnResizeHandle
                value={dateW}
                min={DATE_COL_MIN}
                max={dateMax}
                reverse
                onChange={setHistoryDateColWidth}
                onChangeEnd={(w) => commitWidths({ historyDateColWidth: w })}
                title="Resize date column"
              />
            )}
          </div>
          {showDate && (
            <div className="history-col">
              Date
              <ColumnResizeHandle
                value={dateW}
                min={DATE_COL_MIN}
                max={dateMax}
                onChange={setHistoryDateColWidth}
                onChangeEnd={(w) => commitWidths({ historyDateColWidth: w })}
                title="Resize date column"
              />
            </div>
          )}
          {showAuthor && (
            <div className="history-col">
              Author
              <ColumnResizeHandle
                value={authorW}
                min={AUTHOR_COL_MIN}
                max={authorMax}
                onChange={setHistoryAuthorColWidth}
                onChangeEnd={(w) => commitWidths({ historyAuthorColWidth: w })}
                title="Resize author column"
              />
            </div>
          )}
        </div>
        {commits.length === 0 ? (
          <div className="empty-state" role="presentation">
            {busy
              ? 'Loading…'
              : (notice ??
                (headSha
                  ? 'No commits match the search.'
                  : 'No commits yet. Switch to Changes to create the first commit.'))}
          </div>
        ) : (
          <div className="history-virtual-body" role="presentation" style={{ height: totalRows * ROW_HEIGHT }}>
            <div
              className="history-virtual-window"
              role="presentation"
              style={{ transform: `translateY(${offsetY}px)` }}
            >
              {commits.slice(startIndex, endIndex).map((c) => (
                <HistoryRow
                  key={c.sha}
                  commit={c}
                  node={graphBySha.get(c.sha)}
                  maxLane={maxLane}
                  isHead={c.sha === headSha}
                  selected={selectedSha === c.sha}
                  graphWidth={graphWidth}
                  cols={cols}
                  showDate={showDate}
                  showAuthor={showAuthor}
                  rowHeight={ROW_HEIGHT}
                  onSelect={selectCommit}
                  onOpenMenu={onOpenMenu}
                />
              ))}
            </div>
          </div>
        )}
        {(loadingMore || (hasMore && commits.length > 0)) && (
          <div className="history-load-more muted" role="presentation">
            {loadingMore ? 'Loading older commits…' : hasMore ? 'Scroll for older commits' : null}
          </div>
        )}
      </div>
    </div>
  )
})
