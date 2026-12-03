// Continuity motion contracts (interface continuity spec, 2026-12-03).
//
// The spec's guardrails, locked as text so refactors keep them visible:
// - one emphasized curve token carrying the spec's fast-start/slow-settle
//   bezier, reserved for shared-element and capsule moves (the default
//   --motion-standard is NOT replaced);
// - the bottom bar's selected capsule moves on transform only (no left/top
//   animation), squashes mid-flight on a separate pseudo-element, and both
//   halves are in the prefers-reduced-motion kill list;
// - every orphan modal wraps in the shared rph-modal transition (see
//   motion-modal-transition-contract.test.mjs for the editor-modals batch).
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const read = (p) => readFile(new URL(`../${p}`, import.meta.url), 'utf8');

test('the emphasized curve token carries the spec bezier without replacing the standard', async () => {
    const css = await read('assets/css/styles.css');
    assert.match(css, /--motion-emphasized: cubic-bezier\(0\.32, 0\.72, 0, 1\);/,
        'the spec fast-start/slow-settle curve needs its own token');
    assert.match(css, /--motion-standard: cubic-bezier\(0\.22, 0\.61, 0\.36, 1\);/,
        'the default curve token stays untouched');
});

test('the bottom tab capsule moves on transform only, squashes mid-flight, and respects reduced motion', async () => {
    const css = await read('assets/css/styles.css');
    const capsuleStart = css.indexOf('.bottom-tab__capsule {');
    assert.ok(capsuleStart > 0, 'the capsule rule must exist');
    const capsuleBlock = css.slice(capsuleStart, css.indexOf('}', capsuleStart));
    // Transform-only movement: position via translateX of a custom property,
    // never left/top transitions.
    assert.match(capsuleBlock, /transform: translateX\(calc\(var\(--tab-capsule-index, 0\) \* 100%\)\);/);
    assert.match(capsuleBlock, /transition: transform 0\.4s var\(--motion-emphasized\);/,
        'the capsule band is the spec 400-450ms on the emphasized curve');
    assert.ok(!/transition:[^;]*(left|top|width|margin)/.test(capsuleBlock),
        'no layout property may be animated on the capsule');
    assert.match(capsuleBlock, /pointer-events: none;/, 'the capsule never intercepts taps');
    // The squash rides the ::before so one element never fights itself for
    // the transform, and compresses height at the widest point (~15%).
    assert.match(css, /\.bottom-tab__capsule\.is-traveling::before \{\s*animation: capsule-travel-squash 0\.4s var\(--motion-emphasized\) both;/);
    assert.match(css, /@keyframes capsule-travel-squash \{\s*45% \{ transform: scaleX\(1\.14\) scaleY\(0\.85\); \}\s*\}/);
    // Colors for both themes live on the bar's variable block.
    assert.match(css, /--tab-bar-capsule: rgba\(37, 99, 235, 0\.08\);/);
    assert.match(css, /\[data-theme='dark'\] \.bottom-tab-bar \{[\s\S]{0,200}--tab-bar-capsule: rgba\(147, 197, 253, 0\.10\);/);
    // Reduced motion: travel becomes an instant swap and the squash never
    // runs. Both entries live in the shared kill list — the transition entry
    // sits right before `.bottom-tab` (kept last so the tab-nav contract's
    // adjacency window still matches), the squash entry before the modal
    // panel pair (whose adjacency the modal contract locks).
    assert.match(css, /\.bottom-tab__capsule,[\s\S]{0,120}\.bottom-tab \{[\s\S]{0,120}transition-duration: 0\.01ms !important;/);
    assert.match(css, /\.bottom-tab__capsule\.is-traveling::before,[\s\S]{0,400}animation: none !important;/);
});

test('every resident modal in ModalDialog.vue rides the shared rph-modal transition', async () => {
    const src = await read('src/components/common/ModalDialog.vue');
    // Eight modals live here: model selector, context viewer, story branch,
    // branch name editor, memory migration notice, memory citations, author
    // notice, user setup. Each must carry the shared transition and each
    // panel the hook class; none may keep the entrance-only root fade.
    const wrapped = (src.match(/<transition name="rph-modal">/g) || []).length;
    assert.equal(wrapped, 8, 'all eight modals must be wrapped');
    const panels = (src.match(/rph-modal-panel/g) || []).length;
    assert.ok(panels >= 8, 'every modal panel carries the rph-modal-panel hook');
    const blockStart = src.indexOf('<template>');
    const blockEnd = src.indexOf('</template>');
    const template = src.slice(blockStart, blockEnd);
    assert.ok(!/class="fixed inset-0[^"]*animate-fade-in/.test(template),
        'backdrop roots must not rely on entrance-only animate-fade-in');
});
