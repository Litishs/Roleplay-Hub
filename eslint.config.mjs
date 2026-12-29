// Flat config for ESLint (2026-11-27 architecture audit, P0 #5).
//
// Orientation: correctness only — undefined references, unused imports,
// duplicated keys, unsafe language patterns. Style rules stay off on
// purpose: the linter must never fight the existing codebase or block a
// refactor over formatting, so there is intentionally no stylistic plugin.
//
// Generated trees (dist/, assets/vendor/, assets/generated/) and the native
// android shell are not lintable JS source and are ignored wholesale.
//
// Vue is loaded as a UMD global by a script tag in character/index.html and
// read that way by the generated assets/js/ui-select.js shim, so it is
// declared as a readonly page global. marked, DOMPurify and Sortable are
// module imports since arch slimming D1 and are no longer declared here.
import js from '@eslint/js';
import pluginVue from 'eslint-plugin-vue';
import globals from 'globals';

const PAGE_UMD_GLOBALS = {
    Vue: 'readonly'
};

export default [
    {
        ignores: [
            'dist/**',
            'assets/vendor/**',
            'assets/generated/**',
            'android/**',
            'debug_apk/**',
            'node_modules/**',
            'documents/**',
            // Local-only toolchain dirs (never tracked); gradle cache backups
            // contain third-party transformed bundles that are not lintable.
            '.toolchains/**',
            // Scratch space per AGENTS §1.6 — gitignored, so CI never lints
            // it; keeping it out locally matches the CI scope.
            'tmp/**'
        ]
    },
    {
        files: ['**/*.{js,mjs}'],
        languageOptions: {
            ecmaVersion: 'latest',
            sourceType: 'module',
            globals: { ...globals.browser, ...globals.node, ...PAGE_UMD_GLOBALS }
        },
        rules: {
            ...js.configs.recommended.rules,
            // `catch (e) {}` blocks that deliberately swallow an error are an
            // accepted idiom here (storage and bridge calls degrade silently);
            // only unused imports/vars matter for this audit.
            'no-empty': ['error', { allowEmptyCatch: true }],
            'no-unused-vars': ['error', { argsIgnorePattern: '^_', caughtErrors: 'none', varsIgnorePattern: '^_' }],
            // Off until each site is reviewed: fixing a dead store or adding
            // `{ cause }` changes runtime behavior, which is not a zero-risk
            // mechanical fix. Both are tracked for the follow-up cleanup pass
            // rather than silenced per-site.
            'no-useless-assignment': 'off',
            'preserve-caught-error': 'off'
        }
    },
    // Vue SFCs: the essential preset catches real breakage (unused
    // registrations, duplicate attributes, broken v-model) without the
    // stylistic noise the higher presets add.
    ...pluginVue.configs['flat/essential'].map(config => ({
        ...config,
        files: ['src/**/*.vue']
    }))
];
