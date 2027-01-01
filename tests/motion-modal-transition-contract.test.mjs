// Shared modal exit-transition contract (motion plan P1, 2026-12-01).
//
// Every editor modal used to mount with entrance-only animate-fade-in and
// unmount instantly (v-if, zero exit). They now share one Vue
// <transition name="rph-modal"> wrapper: root fades, panel pops, and the
// leave phase carries pointer-events: none so taps during the 0.15s exit
// cannot re-trigger the closing action.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const read = (p) => readFile(new URL(`../${p}`, import.meta.url), 'utf8');

// The 11 editor modals + ConfirmDialog's second variant (the first variant
// already had a fade transition of its own). Continuity spec (2026-12-04)
// item 2 pulled ModalDialog.vue's eight resident modals in too: the model
// selector (was a root-only fade), the context viewer, the story-branch
// pair (were opacity-only), and the migration notice / memory citations /
// author notice / user setup (were bare v-if, panel popped in with zero
// animation on every launch).
const MODALS = [
    'src/components/worldinfo/ActiveToolEditorModal.vue',
    'src/components/worldinfo/AutoImageGenModal.vue',
    'src/components/worldinfo/CharacterEditorModal.vue',
    'src/components/worldinfo/CharacterExportModal.vue',
    'src/components/worldinfo/ChatImportConfirmModal.vue',
    'src/components/worldinfo/ExportSelectModal.vue',
    'src/components/worldinfo/ImportPreviewModal.vue',
    'src/components/worldinfo/NoMemoryNeededModal.vue',
    'src/components/worldinfo/PresetEditorModal.vue',
    'src/components/worldinfo/RegexEditorModal.vue',
    'src/components/worldinfo/UiTemplateEditorModal.vue',
    'src/components/common/ConfirmDialog.vue',
    'src/components/common/ModalDialog.vue',
];

test('every editor modal wraps its backdrop in the shared rph-modal transition', async () => {
    for (const file of MODALS) {
        const src = await read(file);
        assert.ok(src.includes('<transition name="rph-modal">'),
            `${file} must wrap its modal in <transition name="rph-modal">`);
        assert.ok(src.includes('</transition>'), `${file} must close the transition`);
    }
});

test('modal roots dropped the entrance-only animate-fade-in and panels carry the hook', async () => {
    for (const file of MODALS) {
        const src = await read(file);
        const wrapStart = src.indexOf('<transition name="rph-modal">');
        const wrapEnd = src.indexOf('</transition>', wrapStart);
        const block = src.slice(wrapStart, wrapEnd);
        // 2027-01-01: a modal built on the design-system ModalShell delegates
        // its backdrop root and panel to the shell — checked once, below.
        if (block.includes('<ModalShell')) continue;
        // Only the BACKDROP ROOT must have lost animate-fade-in — inner
        // content (editor tabs etc.) may legitimately keep it.
        const rootClass = block.match(/<div v-if="[^"]+"\s*\n?\s*class="([^"]*)"/)?.[1] || '';
        assert.ok(!rootClass.includes('animate-fade-in'),
            `${file} backdrop root must not rely on entrance-only animate-fade-in anymore`);
        assert.ok(block.includes('rph-modal-panel'),
            `${file} panel must carry the rph-modal-panel class`);
    }
    const shell = await read('src/components/ui/ModalShell.vue');
    assert.ok(shell.includes('rph-modal-panel'), 'ModalShell panel must carry the rph-modal-panel class');
    assert.ok(!shell.includes('animate-fade-in'), 'ModalShell must not rely on entrance-only animate-fade-in');
});

test('styles.css drives the shared transition (root fade, panel pop, exit guard)', async () => {
    const css = await read('assets/css/styles.css');
    assert.match(css, /\.rph-modal-enter-active \{[^}]*transition: opacity var\(--motion-base\) var\(--motion-standard\);/);
    assert.match(css, /\.rph-modal-leave-active \{[^}]*transition: opacity 0\.15s ease-in;[^}]*pointer-events: none;/);
    assert.match(css, /\.rph-modal-enter-from,\s*\n\s*\.rph-modal-leave-to \{\s*opacity: 0;/);
    assert.match(css, /\.rph-modal-enter-active \.rph-modal-panel \{\s*animation: rph-modal-in 0\.24s var\(--motion-spring\);/);
    assert.match(css, /\.rph-modal-leave-active \.rph-modal-panel \{\s*animation: rph-modal-out 0\.15s ease-in;/);
    assert.match(css, /@keyframes rph-modal-in \{\s*from \{ opacity: 0; transform: translateY\(0\.5rem\) scale\(0\.96\); \}/);
    assert.match(css, /@keyframes rph-modal-out \{\s*to \{ opacity: 0; transform: scale\(0\.98\); \}/);
});

test('reduced motion skips the shared modal transition entirely', async () => {
    const css = await read('assets/css/styles.css');
    // Transition duration collapses...
    assert.match(css, /prefers-reduced-motion: reduce\)[\s\S]{0,1800}\.rph-modal-enter-active,[\s\S]{0,200}\.rph-modal-leave-active,[\s\S]{0,300}transition-duration: 0\.01ms !important;/);
    // ...and the panel pop animations are killed outright.
    assert.match(css, /\.rph-modal-enter-active \.rph-modal-panel,\s*\n\s*\.rph-modal-leave-active \.rph-modal-panel \{[\s\S]{0,300}animation: none !important;/);
});
