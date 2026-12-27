// Two sets of rules for bugs `tsc` cannot see. typescript-eslint, with type information: lost promises,
// switches that miss a case, values printed as [object Object]. React hooks, with the React Compiler checks:
// stale closures, missing effect dependencies, refs read during render, state set synchronously in effects.
import { defineConfig } from 'eslint/config'
import reactHooks from 'eslint-plugin-react-hooks'
import tseslint from 'typescript-eslint'

const typeAware = {
  parserOptions: {
    // The scripts and this file belong to no tsconfig.
    projectService: { allowDefaultProject: ['*.mjs', 'scripts/*.mjs', 'scripts/*.cjs'] },
    tsconfigRootDir: import.meta.dirname
  }
}

const typeAwareRules = {
  // Off: the async IPC handlers have no await, and turn a failed check into a rejection by being async.
  '@typescript-eslint/require-await': 'off',
  // Passing on what was caught, or an abort signal's reason, is not a new non-Error rejection.
  '@typescript-eslint/prefer-promise-reject-errors': ['error', { allowThrowingAny: true, allowThrowingUnknown: true }],
  '@typescript-eslint/no-unused-vars': [
    'error',
    { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_', destructuredArrayIgnorePattern: '^_' }
  ],
  '@typescript-eslint/switch-exhaustiveness-check': ['error', { considerDefaultExhaustiveForUnions: true }],
  // `typeof import('…')` is how a lazily loaded module is typed.
  '@typescript-eslint/consistent-type-imports': ['error', { disallowTypeAnnotations: false }]
  // Not `no-unnecessary-condition`: it reports `if (cancelled)` after an await and guards on IPC and Git data.
}

// `any` from JSON and mocks is ordinary outside the app, and methods are looked at without being called.
const looseAnyRules = {
  '@typescript-eslint/no-unsafe-argument': 'off',
  '@typescript-eslint/no-unsafe-assignment': 'off',
  '@typescript-eslint/no-unsafe-call': 'off',
  '@typescript-eslint/no-unsafe-member-access': 'off',
  '@typescript-eslint/no-unsafe-return': 'off',
  '@typescript-eslint/unbound-method': 'off'
}

export default defineConfig(
  { ignores: ['out/**', 'dist/**', 'node_modules/**', '.claude/**'] },
  { linterOptions: { reportUnusedDisableDirectives: 'error' } },
  {
    files: ['src/**/*.{ts,tsx}', '*.ts'],
    extends: [tseslint.configs.recommendedTypeChecked],
    languageOptions: typeAware,
    rules: typeAwareRules
  },
  {
    files: ['tests/**/*.{ts,tsx}', 'services/**/*.ts'],
    extends: [tseslint.configs.recommendedTypeChecked],
    languageOptions: typeAware,
    rules: { ...typeAwareRules, ...looseAnyRules }
  },
  {
    files: ['scripts/**/*.{mjs,cjs}', '*.mjs'],
    extends: [tseslint.configs.recommendedTypeChecked],
    languageOptions: {
      ...typeAware,
      globals: { Buffer: 'readonly', URL: 'readonly', console: 'readonly', process: 'readonly' }
    },
    rules: {
      ...typeAwareRules,
      ...looseAnyRules,
      // Nothing type-checks these files, so a misspelled name is found here.
      'no-undef': 'error'
    }
  },
  {
    files: ['scripts/**/*.cjs'],
    languageOptions: { sourceType: 'commonjs' },
    rules: { '@typescript-eslint/no-require-imports': 'off' }
  },
  {
    // The only React code; the compiler checks are slow, so they do not run on the rest.
    files: ['src/renderer/**/*.{ts,tsx}'],
    plugins: { 'react-hooks': reactHooks },
    rules: {
      ...reactHooks.configs['recommended-latest'].rules,
      // A missing dependency is a bug, not a style warning.
      'react-hooks/exhaustive-deps': 'error'
    }
  },
  {
    files: ['src/renderer/**/*.{ts,tsx}'],
    rules: {
      // The package entry adds Monaco's language services, whose workers a diff would start.
      'no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: 'monaco-editor',
              message: 'Import Monaco from lib/monaco-api: this entry also loads its TypeScript, CSS, HTML and JSON language services.'
            }
          ]
        }
      ]
    }
  }
)
