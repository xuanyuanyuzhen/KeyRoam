import js from '@eslint/js';
import ts from 'typescript-eslint';

export default ts.config(
  { ignores: ['**/dist/**', '**/target/**', 'node_modules/**', '.tools/**', '.test-data/**', 'output/**', 'release/**', '.playwright-cli/**', '.local-only/**'] },
  js.configs.recommended,
  ...ts.configs.recommended,
  { files: ['scripts/*.mjs'], languageOptions: { globals: { console: 'readonly', process: 'readonly', document: 'readonly', innerWidth: 'readonly', getComputedStyle: 'readonly' } } },
  { files: ['scripts/raw-cdp.mjs'], languageOptions: { globals: { WebSocket: 'readonly', fetch: 'readonly', setTimeout: 'readonly', clearTimeout: 'readonly' } } },
  { files: ['**/*.ts'], rules: { '@typescript-eslint/no-explicit-any': 'error' } },
);
