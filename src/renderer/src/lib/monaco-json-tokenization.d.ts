// monaco-editor publishes no types for this module.
declare module 'monaco-editor/languages/features/json/tokenization' {
  import type { languages } from 'monaco-editor/editor'

  /** `supportComments`: comments are colored as comments instead of as errors. */
  export function createTokenizationSupport(supportComments: boolean): languages.TokensProvider
}
