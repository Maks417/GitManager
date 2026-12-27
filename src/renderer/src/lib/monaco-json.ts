import * as monaco from './monaco-api'

/**
 * JSON, which has no Monarch grammar: the tokenizer of Monaco's JSON language service, without the service. The
 * service's own registration would load 0.4 MB more for the first JSON file and ship a worker the app never starts.
 */
export function registerJson(): void {
  monaco.languages.register({
    id: 'json',
    extensions: ['.json', '.bowerrc', '.jshintrc', '.jscsrc', '.eslintrc', '.babelrc', '.har'],
    aliases: ['JSON', 'json'],
    mimetypes: ['application/json']
  })
  monaco.languages.setLanguageConfiguration('json', {
    wordPattern: /(-?\d*\.\d\w*)|([^[{\]}:",\s]+)/g,
    comments: { lineComment: '//', blockComment: ['/*', '*/'] },
    brackets: [
      ['{', '}'],
      ['[', ']']
    ],
    autoClosingPairs: [
      { open: '{', close: '}', notIn: ['string'] },
      { open: '[', close: ']', notIn: ['string'] },
      { open: '"', close: '"', notIn: ['string'] }
    ]
  })
  monaco.languages.registerTokensProviderFactory('json', {
    create: async () => {
      const { createTokenizationSupport } = await import('monaco-editor/languages/features/json/tokenization')
      return createTokenizationSupport(true)
    }
  })
}
