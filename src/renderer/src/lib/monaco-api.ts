/**
 * The Monaco the app uses: the editor, the built-in features that work on plain text, and Monarch syntax highlighting.
 * Left out are the TypeScript/JavaScript, CSS, HTML and JSON language services of the `monaco-editor` entry: a diff of
 * such a file would start that service's worker — for TypeScript and JavaScript one TypeScript compiler each, which
 * Monaco never stops — only to check code in a read-only diff that shows no diagnostics. Import Monaco from here, never
 * from 'monaco-editor' (lint enforces it).
 */
// One by one instead of `features/register.all`, which adds 0.4 MB of features that need a language service or an AI
// provider: inline completions, code actions, code lens, go to definition, rename, inlay and parameter hints, format.
import 'monaco-editor/features/anchorSelect/register'
import 'monaco-editor/features/bracketMatching/register'
import 'monaco-editor/features/caretOperations/register'
import 'monaco-editor/features/clipboard/register'
import 'monaco-editor/features/codeEditor/register'
import 'monaco-editor/features/codicon/register'
import 'monaco-editor/features/comment/register'
import 'monaco-editor/features/contextmenu/register'
import 'monaco-editor/features/cursorUndo/register'
import 'monaco-editor/features/diffEditor/register'
import 'monaco-editor/features/dnd/register'
import 'monaco-editor/features/dropOrPasteInto/register'
import 'monaco-editor/features/find/register'
import 'monaco-editor/features/folding/register'
import 'monaco-editor/features/fontZoom/register'
import 'monaco-editor/features/gotoLine/register'
import 'monaco-editor/features/hover/register'
import 'monaco-editor/features/inPlaceReplace/register'
import 'monaco-editor/features/indentation/register'
import 'monaco-editor/features/insertFinalNewLine/register'
import 'monaco-editor/features/inspectTokens/register'
import 'monaco-editor/features/lineSelection/register'
import 'monaco-editor/features/linesOperations/register'
import 'monaco-editor/features/links/register'
import 'monaco-editor/features/longLinesHelper/register'
import 'monaco-editor/features/middleScroll/register'
import 'monaco-editor/features/multicursor/register'
import 'monaco-editor/features/placeholderText/register'
import 'monaco-editor/features/quickCommand/register'
import 'monaco-editor/features/quickHelp/register'
import 'monaco-editor/features/quickOutline/register'
import 'monaco-editor/features/readOnlyMessage/register'
import 'monaco-editor/features/sectionHeaders/register'
import 'monaco-editor/features/smartSelect/register'
import 'monaco-editor/features/snippet/register'
import 'monaco-editor/features/stickyScroll/register'
import 'monaco-editor/features/toggleHighContrast/register'
import 'monaco-editor/features/toggleTabFocusMode/register'
import 'monaco-editor/features/tokenization/register'
import 'monaco-editor/features/unicodeHighlighter/register'
import 'monaco-editor/features/unusualLineTerminators/register'
import 'monaco-editor/features/wordHighlighter/register'
import 'monaco-editor/features/wordOperations/register'
import 'monaco-editor/features/wordPartOperations/register'
// Word suggestions while typing. `features/suggest` is only the bridge to inline completions.
import 'monaco-editor/editor/contrib/suggest/browser/suggestController'
// Syntax colors for every language; each grammar loads on first use.
import 'monaco-editor/languages/definitions/register.all'

export * from 'monaco-editor/editor'
