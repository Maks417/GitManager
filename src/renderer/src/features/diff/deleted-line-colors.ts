import type * as monaco from '../../lib/monaco-api'

/** Tokens arrive in many short steps; the deleted lines are drawn again once they stop. */
const SETTLE_MS = 30

/** Monaco has the event but leaves it out of its types. */
type ModelWithTokenEvent = monaco.editor.ITextModel & {
  onDidChangeTokens?: (listener: () => void) => monaco.IDisposable
}

/**
 * Gives an inline diff's deleted lines their syntax colors. Monaco draws them as fixed HTML when the diff arrives and
 * is meant to draw them again once the old text is tokenized, but reads the tokenizer's state just before that state
 * is set: when the diff is the faster of the two, the lines stay plain.
 */
export function colorDeletedLines(
  diffEditor: monaco.editor.IStandaloneDiffEditor,
  original: monaco.editor.ITextModel
): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined
  const redraw = (): void => {
    // Before the diff there is nothing to redraw: the lines are then drawn from the tokens there are.
    if (!diffEditor.getLineChanges()?.length) return
    // Any change of view zones makes the diff editor build its own again.
    diffEditor.getModifiedEditor().changeViewZones((zones) => {
      zones.removeZone(zones.addZone({ afterLineNumber: 0, heightInPx: 0, domNode: document.createElement('div') }))
    })
  }
  const subscription = (original as ModelWithTokenEvent).onDidChangeTokens?.(() => {
    clearTimeout(timer)
    timer = setTimeout(redraw, SETTLE_MS)
  })
  return () => {
    clearTimeout(timer)
    subscription?.dispose()
  }
}
