import { useRef, useState } from 'react'
import type React from 'react'
import { detectEol } from '@merge-core/conflict'
import * as monaco from '../../lib/monaco-api'

export type Pane = 'ours' | 'base' | 'result' | 'theirs'
export type CodeEditor = monaco.editor.IStandaloneCodeEditor

/** An editor that is still shown: @monaco-editor/react disposes editors whose pane unmounts, which drops the model. */
export function live(editor: CodeEditor | undefined): CodeEditor | null {
  return editor && editor.getModel() ? editor : null
}

export interface PaneEditors {
  editors: React.RefObject<Partial<Record<Pane, CodeEditor>>>
  /** Bumped whenever an editor mounts, so the effects that decorate and link editors run for the new one. */
  mounts: number
  onEditorMount: (pane: Pane, editor: CodeEditor) => void
}

/** The mounted editor of each pane. @monaco-editor/react creates and disposes them. */
export function usePaneEditors(): PaneEditors {
  const editors = useRef<Partial<Record<Pane, CodeEditor>>>({})
  const [mounts, setMounts] = useState(0)
  const onEditorMount = (pane: Pane, editor: CodeEditor): void => {
    editors.current[pane] = editor
    // Monaco keeps one line ending per model and picks the platform's for text without any, which would turn the
    // whole result CRLF on Windows: keep the file's own.
    if (pane === 'result') {
      const crlf = detectEol(editor.getValue()) === '\r\n'
      editor.getModel()?.setEOL(crlf ? monaco.editor.EndOfLineSequence.CRLF : monaco.editor.EndOfLineSequence.LF)
    }
    setMounts((n) => n + 1)
  }
  return { editors, mounts, onEditorMount }
}
