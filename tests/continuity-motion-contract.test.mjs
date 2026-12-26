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

test('the shared-element flight module arms at the tap, flies on one transform, and swaps in the same frame', async () => {
    const src = await read('src/modules/motion-flight.mjs');
    // Reduced-motion goes through the singleton, never a raw matchMedia.
    assert.match(src, /import \{ prefersReducedMotion \} from '\.\/motion-preference\.mjs';/);
    assert.ok(!src.includes('matchMedia('), 'no scattered matchMedia calls');
    for (const fn of ['armFlightFromElement', 'dropArmedFlight', 'playArmedFlight', 'cancelActiveFlight']) {
        assert.ok(src.includes(`export const ${fn}`), `${fn} must be exported`);
    }
    assert.match(src, /globalThis\.RPHMotionFlight = RPHMotionFlight;/, 'window compat exposure');
    // The flight is one WAAPI transform (translate + scale) with the spec
    // curve; landing geometry is live-measured, never estimated.
    assert.match(src, /flyer\.animate\(\[/);
    assert.match(src, /easing: 'cubic-bezier\(0\.32, 0\.72, 0, 1\)'/);
    assert.match(src, /fill: 'forwards'/);
    // Handoff safety: a destination showing a different image refuses the
    // flight so the swap can never mismatch pixels.
    assert.match(src, /targetEl\.getAttribute\('src'\) !== source\.src\)[^\n]*return false/);
    // Same-frame handoff: real element restored and flyer removed at finish.
    assert.match(src, /animation\.onfinish = \(\) => \{[\s\S]{0,200}targetEl\.style\.opacity = '';[\s\S]{0,200}flyer\.remove\(\);/);
    // Every new flight tears down an in-flight one first (pop mid-flight).
    assert.match(src, /const flyImage = \(source, targetEl, durationMs\) => \{\s*if \(!source[\s\S]{0,600}cancelActiveFlight\(\);/);
    // Reverse flights (pattern a return) fly between two live elements and
    // refuse landings outside the viewport.
    assert.match(src, /export const playFlightBetweenElements = \(sourceEl, targetEl, durationMs[\s\S]{0,200}return flyImage\(source, targetEl, durationMs\);/);
    assert.match(src, /rect\.bottom < 0 \|\| rect\.top > /);
});

test('the avatar flight is wired from both entry lists into the chat header', async () => {
    const conv = await read('src/components/chat/ConversationList.vue');
    assert.match(conv, /@click="openConversation\(\$event, item\)"/);
    assert.match(conv, /armFlightFromElement\(event\?\.currentTarget\);/);
    assert.match(conv, /import \{ armFlightFromElement \} from "\.\.\/\.\.\/modules\/motion-flight\.mjs";/);

    const panel = await read('src/components/views/CharacterPanel.vue');
    assert.match(panel, /@click="openCharacterCard\(\$event, char\.originalIndex\)"/);
    // Batch-delete taps keep their own flow and arm nothing.
    assert.match(panel, /if \(ctx\?\.isBatchDeleteMode\?\.value\) \{[\s\S]{0,200}return;[\s\S]{0,200}\}[\s\S]{0,200}armFlightFromElement\(event\?\.currentTarget\);/);

    const html = await read('index.html');
    assert.match(html, /class="chat-header-avatar w-9 h-9 rounded-full object-cover/,
        'the chat header avatar carries the flight landing marker');

    const app = await read('src/modules/app.mjs');
    assert.match(app, /import \{ dropArmedFlight, playArmedFlight, playFlightBetweenElements \} from '\.\/motion-flight\.mjs';/);
    // Diverted or failed pushes drop the armed capture...
    assert.match(app, /if \(to !== 'chat' \|\| direction !== 'push'\) dropArmedFlight\(\);/);
    assert.match(app, /earlyPagePush\.to = null;[\s\S]{0,200}dropArmedFlight\(\);/,
        'a retracted push drops the capture');
    // ...the reveal phase (post first paint) flies it into the header...
    assert.match(app, /if \(to === 'chat'\) \{\s*playArmedFlight\(document\.querySelector\('\[data-page-view="chat"\] \.chat-header-avatar'\)\);\s*\}/);
    // ...and the pop sends the header avatar back to its list row (uuid
    // lookup; privacy-redacted rows are excluded from the flight).
    assert.match(app, /if \(from === 'chat' && isTabRoot\(to\)\) \{[\s\S]{0,1200}playFlightBetweenElements\(header, rowImg\?\.closest\('\.is-redacted'\) \? null : rowImg\);/);
    const rowList = await read('src/components/chat/ConversationList.vue');
    assert.match(rowList, /:data-char-uuid="item\.char\?\.uuid \|\| ''"/);

    const css = await read('assets/css/styles.css');
    assert.match(css, /\.rph-flight-flyer \{\s*position: fixed;\s*z-index: 60;\s*object-fit: cover;\s*pointer-events: none;\s*will-change: transform;\s*\}/);
});

test('the ui-select menu grows out of the trigger edge and staggers its entries', async () => {
    const src = await read('src/modules/ui-select.mjs');
    // The flip side must be known BEFORE the menu renders (the enter-from
    // class is read at insertion), so openMenu measures first.
    assert.match(src, /const openMenu = async \(\) => \{\s*if \(props\.disabled\) return;\s*\/\/ Measure BEFORE the menu renders[\s\S]{0,200}updateMenuPosition\(\);\s*isOpen\.value = true;/);
    assert.match(src, /menuOpensAbove\.value = openAbove;/);
    // Grow direction and origin follow the trigger edge; entries stagger 25ms
    // capped at 8 steps via the --opt-i index var.
    assert.match(src, /:enter-from-class="menuOpensAbove \? 'opacity-0 translate-y-1 scale-\[0\.98\]' : 'opacity-0 -translate-y-1 scale-\[0\.98\]'"/);
    assert.match(src, /'rph-select-menu /);
    assert.match(src, /menuOpensAbove \? 'is-open-above' : ''/);
    assert.equal((src.match(/--opt-i/g) || []).length >= 2, true, 'group labels and options carry the stagger index');

    const css = await read('assets/css/styles.css');
    assert.match(css, /\.rph-select-menu \{\s*transform-origin: top center;\s*\}/);
    assert.match(css, /\.rph-select-menu\.is-open-above \{\s*transform-origin: bottom center;\s*\}/);
    assert.match(css, /\.rph-select-menu \[role="option"\],\s*\n\s*\.rph-select-menu \.rph-select-group-label \{\s*animation: rph-select-option-in var\(--motion-base\) var\(--motion-standard\) both;\s*animation-delay: calc\(min\(var\(--opt-i, 0\), 8\) \* 25ms\);\s*\}/);
    assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{\s*\.rph-select-menu,[\s\S]{0,300}animation: none !important;/,
        'menu growth and stagger collapse under reduced motion');
});

test('the apiw chip menu grows out of the press point with staggered entries', async () => {
    // 2026-12-26: the menu moved with the provider rows into the pane
    // component; the clamp maths lives in the useProviderPane composable.
    const [src, paneSource] = await Promise.all([
        read('src/components/api/ApiProviderPane.vue'),
        read('src/composables/useProviderPane.mjs')
    ]);
    // The clamp records whether the press sat outside the clamped rect, so
    // the growth origin can flip to the clamped edge.
    assert.match(paneSource, /flipX: pressX > maxX,\s*\n\s*flipY: pressY > maxY,/);
    assert.match(src, /<transition name="rph-chipmenu">/);
    assert.match(src, /<transition name="rph-chipmenu-fade">/);
    assert.match(src, /\{ 'is-flip-x': pane\.menu\.flipX, 'is-flip-y': pane\.menu\.flipY \}/);
    assert.match(src, /style="--item-i: 0"/);

    const css = await read('assets/css/styles.css');
    assert.match(css, /\.apiw-chip-menu \{\s*transform-origin: top left;\s*\}/);
    for (const [cls, origin] of [['is-flip-x', 'top right'], ['is-flip-y', 'bottom left'], ['is-flip-x\\.is-flip-y', 'bottom right']]) {
        assert.match(css, new RegExp(`\\.apiw-chip-menu\\.${cls} \\{\\s*transform-origin: ${origin.replace(/ /g, ' ')};\\s*\\}`));
    }
    assert.match(css, /\.rph-chipmenu-enter-active \.apiw-menu-item \{\s*animation: apiw-menu-item-in var\(--motion-fast\) var\(--motion-standard\) both;\s*animation-delay: calc\(var\(--item-i, 0\) \* 25ms\);\s*\}/);
    assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{\s*\.rph-chipmenu-enter-active,[\s\S]{0,400}animation: none !important;/);
});

test('the character grid glides survivors on delete/sort and the add-character modal rides rph-modal', async () => {
    const src = await read('src/components/views/CharacterPanel.vue');
    // Both grids (mobile 2-col, desktop responsive) are transition-groups on
    // the same char-grid name with the leave-pinning hook.
    const groups = (src.match(/<transition-group tag="div" name="char-grid"/g) || []).length;
    assert.equal(groups, 2, 'mobile and desktop grids must both FLIP');
    assert.equal((src.match(/@before-leave="onCardBeforeLeave"/g) || []).length, 2);
    assert.match(src, /const onCardBeforeLeave = \(el\) => \{[\s\S]{0,400}el\.style\.position = 'absolute';\s*\};/);
    // The add-character modal (missed in the original modal sweep) shares the
    // resident-modal treatment.
    assert.match(src, /<transition name="rph-modal">\s*\n\s*<div v-if="showAddCharacterMenu"/);
    assert.match(src, /class="compact-modal-panel rph-modal-panel">/);
    assert.ok(!/class="fixed inset-0[^"]*animate-fade-in/.test(src), 'no entrance-only backdrop root remains');

    const css = await read('assets/css/styles.css');
    assert.match(css, /\.char-grid-move \{\s*transition: transform var\(--motion-base\) var\(--motion-standard\);\s*\}/);
    assert.match(css, /\.char-grid-leave-active \{\s*transition: opacity var\(--motion-fast\) ease-in;\s*\}/);
    assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{\s*\.char-grid-move,[\s\S]{0,200}transition: none !important;/);
});

test('the conversation list filter glides survivors and fades filtered rows', async () => {
    const src = await read('src/components/chat/ConversationList.vue');
    // The row wrapper is the transition-group; the first-mount stagger
    // binding and its animationend handlers ride along untouched, and the
    // empty state gained a key so the group stays keyed.
    assert.match(src, /<transition-group tag="div" name="conv-filter"/);
    assert.match(src, /'stagger-batch': staggerOpen/);
    assert.match(src, /@animationend="endStaggerOnLast\(\$event\)"/);
    assert.match(src, /key="empty"/);
    assert.match(src, /const onRowBeforeLeave = \(el\) => \{[\s\S]{0,400}el\.style\.position = 'absolute';\s*\};/);

    const css = await read('assets/css/styles.css');
    assert.match(css, /\.conv-filter-move \{\s*transition: transform var\(--motion-base\) var\(--motion-standard\);\s*\}/);
    assert.match(css, /\.conv-filter-leave-active \{\s*transition: opacity var\(--motion-fast\) ease-in;\s*\}/);
    assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{\s*\.conv-filter-move,[\s\S]{0,200}transition: none !important;/);
});
