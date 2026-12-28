import { useEffect, useId, useState } from 'react'
import type React from 'react'
import type { AppPreferences, ExternalTool, ExternalTools, ToolKind } from '@shared/ipc'
import { Banner, Button, Modal, SegmentedControl, Select } from '../../components/ui'
import { toErrorMessage } from '../../lib/errors'
import { IS_MAC } from '../../lib/platform'
import { PREFERENCE_SECTIONS, toolOptions, type PreferenceRow } from '../../logic/preference-rows'
import { useLayoutPrefsState } from '../../state/LayoutProvider'
import { useSessionActions } from '../../state/RepoSessionProvider'

type Save = (partial: Partial<AppPreferences>) => void

function PreferenceRowView({ row, prefs, save }: { row: PreferenceRow; prefs: AppPreferences; save: Save }): React.JSX.Element {
  const noteId = useId()
  if (row.kind === 'choice') {
    return (
      <div className="preference-row">
        <span>{row.label}</span>
        <SegmentedControl<string>
          ariaLabel={row.label}
          value={prefs[row.key]}
          options={row.options}
          onChange={(value) => save({ [row.key]: value })}
        />
      </div>
    )
  }
  if (row.kind === 'minutes') {
    return (
      <div className="preference-row">
        <label htmlFor={noteId}>{row.label}</label>
        <Select
          id={noteId}
          disabled={!prefs[row.enabledBy]}
          value={prefs[row.key]}
          onChange={(e) => {
            const minutes = row.options.find((option) => String(option) === e.target.value)
            if (minutes !== undefined) save({ [row.key]: minutes })
          }}
        >
          {row.options.map((minutes) => (
            <option key={minutes} value={minutes}>
              {minutes} minutes
            </option>
          ))}
        </Select>
      </div>
    )
  }
  return (
    <div>
      <label className="row-inline">
        <input
          type="checkbox"
          checked={prefs[row.key]}
          aria-describedby={row.note ? noteId : undefined}
          onChange={(e) => save({ [row.key]: e.target.checked })}
        />
        {row.label}
      </label>
      {row.note && (
        <p id={noteId} className="muted text-sm preference-note">
          {row.note}
        </p>
      )}
    </div>
  )
}

interface ToolRowProps {
  label: string
  /** The entry for "nothing chosen". */
  defaultLabel: string
  found: readonly ExternalTool[]
  saved: string | null
  onChoose: (path: string | null) => void
  onPick: () => void
}

function ToolRow({ label, defaultLabel, found, saved, onChoose, onPick }: ToolRowProps): React.JSX.Element {
  const id = useId()
  return (
    <div>
      <div className="preference-row">
        <label htmlFor={id}>{label}</label>
        <div className="preference-tool">
          <Select id={id} value={saved ?? ''} onChange={(e) => onChoose(e.target.value || null)}>
            <option value="">{defaultLabel}</option>
            {toolOptions(found, saved).map((tool) => (
              <option key={tool.path} value={tool.path}>
                {tool.name}
              </option>
            ))}
          </Select>
          <Button onClick={onPick} aria-label={`Choose another program: ${label}`}>
            Browse…
          </Button>
        </div>
      </div>
      {saved && (
        <p className="muted text-xs cell-ellipsis preference-tool-path" title={saved}>
          {saved}
        </p>
      )}
    </div>
  )
}

/** Every preference in one place. A change is saved and applied at once. */
export function PreferencesModal({ onClose }: { onClose: () => void }): React.JSX.Element {
  const { prefs, setPrefs } = useLayoutPrefsState()
  const { afterGitMutation } = useSessionActions()
  const [tools, setTools] = useState<ExternalTools>({ editors: [], terminals: [] })
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    window.gitManager.shell.listTools().then(
      (found) => {
        if (!cancelled) setTools(found)
      },
      (err: unknown) => {
        if (!cancelled) setError(toErrorMessage(err))
      }
    )
    return () => {
      cancelled = true
    }
  }, [])

  const attempt = async (action: () => Promise<void>): Promise<void> => {
    setError(null)
    try {
      await action()
    } catch (err) {
      setError(toErrorMessage(err))
    }
  }

  const save: Save = (partial) =>
    void attempt(async () => {
      setPrefs(await window.gitManager.prefs.set(partial))
      // Nothing was watched until now: catch up with what changed meanwhile.
      if (partial.liveStatusWatch) await afterGitMutation()
    })

  const pick = (kind: ToolKind): void =>
    void attempt(async () => {
      const tool = await window.gitManager.shell.pickProgram(kind)
      if (!tool) return
      setPrefs(await window.gitManager.prefs.set(kind === 'editor' ? { externalEditor: tool.path } : { externalTerminal: tool.path }))
    })

  const defaultTerminal = tools.terminals[0]?.name

  return (
    <Modal title={IS_MAC ? 'Settings' : 'Preferences'} className="preferences-dialog" onClose={onClose}>
      {error && <Banner>{error}</Banner>}
      {prefs && (
        <>
          {PREFERENCE_SECTIONS.map((section) => (
            <section key={section.title} className="preference-section" aria-label={section.title}>
              <h4>{section.title}</h4>
              {section.rows.map((row) => (
                <PreferenceRowView key={row.key} row={row} prefs={prefs} save={save} />
              ))}
            </section>
          ))}
          <section className="preference-section" aria-label="Tools">
            <h4>Tools</h4>
            <ToolRow
              label="External editor"
              defaultLabel="System default"
              found={tools.editors}
              saved={prefs.externalEditor}
              onChoose={(path) => save({ externalEditor: path })}
              onPick={() => pick('editor')}
            />
            {!prefs.externalEditor && (
              <p className="muted text-sm preference-note">
                The system default opens single files. Choose an editor to open whole repositories, and scripts or other
                files the system might run.
              </p>
            )}
            <ToolRow
              label="External terminal"
              defaultLabel={defaultTerminal ? `Default (${defaultTerminal})` : 'Default'}
              found={tools.terminals}
              saved={prefs.externalTerminal}
              onChoose={(path) => save({ externalTerminal: path })}
              onPick={() => pick('terminal')}
            />
          </section>
        </>
      )}
    </Modal>
  )
}
