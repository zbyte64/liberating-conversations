// ESLint flat config shared by every workspace package.
// - typescript-eslint (type-aware rules stay off by default for speed; strict tsc runs separately)
// - eslint-plugin-svelte for .svelte files
import eslint from '@eslint/js';
import prettier from 'eslint-config-prettier';
import svelte from 'eslint-plugin-svelte';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: [
      '**/node_modules/**',
      '**/.svelte-kit/**',
      '**/build/**',
      '**/dist/**',
      '**/.wrangler/**',
      '**/coverage/**',
      '**/playwright-report/**',
      '**/test-results/**',
      '**/.cache/**',
      // Agent tooling and design-review artefacts, not product code.
      '.omp/**',
      '**/.impeccable/**',
      // Gitignored study material and raw fetches; never shipped.
      'research/**',
    ],
  },
  eslint.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: {
      ecmaVersion: 2023,
      sourceType: 'module',
    },
    rules: {
      '@typescript-eslint/consistent-type-imports': ['error', { fixStyle: 'inline-type-imports' }],
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
      'no-console': ['warn', { allow: ['warn', 'error', 'info'] }],
    },
  },
  ...svelte.configs.recommended,
  {
    files: ['**/*.svelte', '**/*.svelte.ts'],
    languageOptions: {
      parserOptions: { parser: tseslint.parser },
    },
  },
  {
    files: [
      'scripts/**/*.{js,mjs,ts}',
      'usability/**/*.mjs',
      'e2e/**/*.ts',
      'spec/conformance/**/*.mjs',
      '*.config.ts',
      '**/*.config.ts',
    ],
    languageOptions: {
      // Conformance harnesses are plain Node scripts that also use the platform globals
      // Node 22 ships (WebSocket, fetch, TextEncoder) without importing them.
      globals: { ...globals.node, ...globals.browser },
    },
    rules: {
      // CLI scripts report progress on stdout.
      'no-console': 'off',
    },
  },
  {
    files: ['apps/web/src/**/*.svelte'],
    rules: {
      // Plain anchors are deliberate: these are static routes, and SvelteKit's resolve()
      // adds nothing here. Revisit when routes take typed parameters.
      'svelte/no-navigation-without-resolve': 'off',
    },
  },
  {
    files: ['apps/web/**/*.svelte', 'apps/web/src/**/*.ts'],
    languageOptions: {
      globals: { ...globals.browser },
    },
  },
  {
    files: ['workers/**/*.ts'],
    languageOptions: {
      globals: { ...globals.worker },
    },
  },
  prettier,
);
