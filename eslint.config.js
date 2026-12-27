import js from '@eslint/js';
import globals from 'globals';

const strict = {
  'no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_', ignoreRestSiblings: true }],
  'no-duplicate-imports': 'error',
  'prefer-const': 'error',
  'no-var': 'error',
  eqeqeq: ['error', 'always', { null: 'ignore' }],
};

export default [
  { ignores: ['dist/', 'index/', '.wrangler/'] },
  js.configs.recommended,
  { files: ['**/*.mjs', '*.js'], languageOptions: { globals: globals.node }, rules: strict },
  // Runs on Cloudflare: Node's own globals do not exist there.
  {
    files: ['mcp/**/*.mjs'],
    languageOptions: {
      globals: { ...Object.fromEntries(Object.keys(globals.node).map((name) => [name, 'off'])), ...globals.serviceworker },
    },
  },
  { files: ['site/*.js'], languageOptions: { globals: globals.browser }, rules: strict },
  // Classic scripts, loaded without type="module".
  { files: ['site/atlas.js', 'site/hero.js', 'site/keys.js'], languageOptions: { sourceType: 'script' }, rules: { 'prefer-const': 'off' } },
];
