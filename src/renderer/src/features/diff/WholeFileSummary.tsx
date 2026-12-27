import type React from 'react'
import type { DiffResult, LfsChange, LfsSide, SubmoduleChange, SubmoduleCommit } from '@shared/ipc'
import { RefPill } from '../../components/ui'
import { NESTED_REPO_EXPLANATION } from '../../lib/copy'
import { lfsHeadline, lfsSideLabel, submoduleHeadline, submoduleNotes } from '../../logic/whole-file-summary'

/** Whether a diff is described by `WholeFileSummary` instead of being shown as text or an image. */
export const hasSummary = (diff: DiffResult): boolean => Boolean(diff.submodule || diff.nestedRepo || diff.lfs)

interface SummaryProps {
  diff: DiffResult
  /** The side of a work-tree diff; null for a commit, a comparison or a stash. */
  side: 'staged' | 'unstaged' | null
}

/** A submodule, a nested repository or a Git LFS file in words: a text diff would show Git's bookkeeping. */
export function WholeFileSummary({ diff, side }: SummaryProps): React.JSX.Element {
  return (
    <div className="file-summary" role="region" aria-label={`Summary of ${diff.path}`} tabIndex={0}>
      {diff.submodule ? (
        <SubmoduleSummary change={diff.submodule} side={side} />
      ) : diff.lfs ? (
        <LfsSummary change={diff.lfs} />
      ) : (
        <>
          <Heading badge="Nested repository" text="Not a submodule" />
          <p className="muted">{NESTED_REPO_EXPLANATION}</p>
        </>
      )}
    </div>
  )
}

function Heading({ badge, text }: { badge: string; text: string }): React.JSX.Element {
  return (
    <h3 className="file-summary-heading">
      <RefPill>{badge}</RefPill>
      <span>{text}</span>
    </h3>
  )
}

function Commit({ commit }: { commit: SubmoduleCommit }): React.JSX.Element {
  return (
    <>
      <span className="sha" title={commit.sha}>
        {commit.sha.slice(0, 7)}
      </span>
      {commit.subject !== null && ` ${commit.subject}`}
    </>
  )
}

function CommitList({ title, commits, count }: { title: string; commits: SubmoduleCommit[]; count: number }): React.JSX.Element | null {
  if (commits.length === 0) return null
  return (
    <section>
      <h4 className="file-summary-list-title muted">{title}</h4>
      <ul className="file-summary-commits">
        {commits.map((commit) => (
          <li key={commit.sha}>
            <Commit commit={commit} />
          </li>
        ))}
        {count > commits.length && <li className="muted">and {(count - commits.length).toLocaleString()} more</li>}
      </ul>
    </section>
  )
}

function SubmoduleSummary({ change, side }: { change: SubmoduleChange; side: SummaryProps['side'] }): React.JSX.Element {
  const same = change.old !== null && change.old.sha === change.new?.sha
  const [oldLabel, newLabel] = change.conflicted ? ['Ours', 'Theirs'] : ['Before', 'After']
  return (
    <>
      <Heading badge="Submodule" text={submoduleHeadline(change)} />
      <dl className="file-summary-sides">
        {same && change.new ? (
          <Side label="Commit">
            <Commit commit={change.new} />
          </Side>
        ) : (
          <>
            {change.old && (
              <Side label={oldLabel}>
                <Commit commit={change.old} />
              </Side>
            )}
            {change.new && (
              <Side label={newLabel}>
                <Commit commit={change.new} />
              </Side>
            )}
          </>
        )}
      </dl>
      {submoduleNotes(change, side).map((note) => (
        <p key={note} className="muted">
          {note}
        </p>
      ))}
      <CommitList title={change.conflicted ? 'Only in theirs' : 'New commits'} commits={change.added} count={change.counts?.added ?? 0} />
      <CommitList title={change.conflicted ? 'Only in ours' : 'Left behind'} commits={change.removed} count={change.counts?.removed ?? 0} />
    </>
  )
}

function Side({ label, children }: { label: string; children: React.ReactNode }): React.JSX.Element {
  return (
    <div>
      <dt className="muted">{label}</dt>
      <dd>{children}</dd>
    </div>
  )
}

function LfsSummary({ change }: { change: LfsChange }): React.JSX.Element {
  const side = (label: string, value: LfsSide | null): React.ReactNode =>
    value && (
      <Side label={label}>
        <span className="sha" title={value.oid ?? undefined}>
          {lfsSideLabel(value)}
        </span>
      </Side>
    )
  return (
    <>
      <Heading badge="Git LFS file" text={lfsHeadline(change)} />
      <dl className="file-summary-sides">
        {side('Before', change.old)}
        {side('After', change.new)}
      </dl>
      <p className="muted">
        Git keeps a small pointer to this file, and Git LFS stores its content. It can only be staged or discarded as a whole.
      </p>
    </>
  )
}
