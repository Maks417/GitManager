import { memo } from 'react'
import type React from 'react'
import { Check, Cloud, GitBranch, Tag } from 'lucide-react'
import type { Commit, GraphNode } from '@shared/ipc'
import { RefPill } from '../../components/ui'
import { formatRelativeDate } from '../../lib/format'
import { refPills, type RefPillItem } from '../../logic/ref-pills'
import { GraphCell } from './GraphCell'

export function commitRowId(sha: string): string {
  return `commit-row-${sha}`
}

export function formatAuthor(c: Commit): string {
  if (c.authorName && c.authorEmail) return `${c.authorName} <${c.authorEmail}>`
  return c.authorName || c.authorEmail || ''
}

const PILL_ICONS = { current: Check, head: Check, local: GitBranch, remote: Cloud, tag: Tag }

function CommitRefPill({ pill }: { pill: RefPillItem }): React.JSX.Element {
  const Icon = PILL_ICONS[pill.kind]
  return (
    <RefPill
      className={`history-ref history-ref-${pill.kind}`}
      title={pill.description}
      // When the pills of a commit do not fit, the long names give way first: a short one cut to "h…" says nothing.
      style={{ flexShrink: Math.max(1, (pill.name.length - 12) * 4) }}
    >
      <Icon size={12} strokeWidth={1.75} aria-hidden="true" />
      <span className="cell-ellipsis">{pill.name}</span>
      {pill.remote && (
        <span className="history-ref-remote-name">
          <Cloud size={12} strokeWidth={1.75} aria-hidden="true" />
          <span className="cell-ellipsis">{pill.remote}</span>
        </span>
      )}
    </RefPill>
  )
}

interface Props {
  commit: Commit
  node?: GraphNode
  maxLane: number
  isHead: boolean
  selected: boolean
  graphWidth: number
  cols: string
  showDate: boolean
  showAuthor: boolean
  rowHeight: number
  onSelect: (sha: string) => void
  onOpenMenu: (commit: Commit, point: { x: number; y: number }) => void
}

function HistoryRowInner({
  commit,
  node,
  maxLane,
  isHead,
  selected,
  graphWidth,
  cols,
  showDate,
  showAuthor,
  rowHeight,
  onSelect,
  onOpenMenu
}: Props): React.JSX.Element {
  const refTitle = commit.refs.length > 0 ? commit.refs.map((r) => r.name).join(', ') : undefined
  const { shown, hidden } = refPills(commit.refs, isHead)
  const hiddenTitle = hidden.map((p) => p.description).join('\n')
  const author = formatAuthor(commit)
  return (
    <div
      id={commitRowId(commit.sha)}
      role="option"
      aria-selected={selected}
      data-sha={commit.sha}
      className={`history-row${selected ? ' selected' : ''}`}
      style={{ gridTemplateColumns: cols, height: rowHeight }}
      onClick={() => onSelect(commit.sha)}
      onContextMenu={(e) => {
        e.preventDefault()
        onSelect(commit.sha)
        onOpenMenu(commit, { x: e.clientX, y: e.clientY })
      }}
      title={[commit.subject, refTitle, commit.shortSha, author].filter(Boolean).join('\n')}
    >
      <GraphCell node={node} maxLane={maxLane} isHead={isHead} width={graphWidth} />
      <div className="cell-ellipsis history-desc">
        {shown.length > 0 && (
          <span
            className="history-refs"
            role="group"
            aria-label={[...shown, ...hidden].map((p) => p.description).join('; ')}
          >
            {shown.map((pill) => (
              <CommitRefPill key={`${pill.kind}:${pill.name}`} pill={pill} />
            ))}
            {hidden.length > 0 && (
              <RefPill className="history-ref-more" title={hiddenTitle}>
                +{hidden.length}
              </RefPill>
            )}
          </span>
        )}
        <span className="cell-ellipsis history-subject">{commit.subject}</span>
      </div>
      {showDate && (
        <div className="cell-ellipsis muted" title={commit.authoredAt}>
          {formatRelativeDate(commit.authoredAt)}
        </div>
      )}
      {showAuthor && (
        <div className="cell-ellipsis muted" title={author}>
          {author}
        </div>
      )}
    </div>
  )
}

export const HistoryRow = memo(HistoryRowInner)
