// Narrow-screen page transition contract (motion plan P2, 2026-12-01; sheet
// first, 2026-12-03).
//
// The slide keeps real DOM alive instead of cloning it (embedded workshop
// iframes and chat card iframes must not re-execute), so the counterpart view
// is held mounted through pageOriginHold while the ghost plays.
//
// 2026-12-03 redesign ("sheet first"): a push no longer waits for the panel's
// chunk, mount and paint before starting the slide - that coupling made the
// animation inherit the load's jank. An empty opaque sheet slides instead,
// on the first frame, with constant smoothness; the real panel mounts beneath
// it and fades in in place when painted. Loading can only delay WHEN the
// content appears, never HOW the animation moves.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const read = (p) => readFile(new URL(`../${p}`, import.meta.url), 'utf8');

const PANEL_VIEWS = [
    ['character-panel', 'characters', 'src/components/views/CharacterPanel.vue'],
    ['generator-panel', 'generator', 'src/components/views/GeneratorPanel.vue'],
    ['square-panel', 'square', 'src/components/views/SquarePanel.vue'],
    ['novel-panel', 'novel', 'src/components/views/NovelPanel.vue'],
    ['settings-panel', 'settings', 'src/components/views/SettingsPanel.vue'],
    ['plugins-panel', 'plugins', 'src/components/views/PluginsPanel.vue'],
    ['presets-panel', 'presets', 'src/components/views/PresetsPanel.vue'],
    ['ui-template-panel', 'uitemplates', 'src/components/views/UiTemplatePanel.vue'],
    ['regex-panel', 'regex', 'src/components/views/RegexPanel.vue'],
    ['tools-panel', 'tools', 'src/components/views/ToolsPanel.vue'],
    ['usage-stats-panel', 'usage', 'src/components/views/UsageStatsPanel.vue'],
    ['api-config-page', 'apiconfig', 'src/components/views/ApiConfigPage.vue'],
    ['memory-panel', 'memory', 'src/components/views/MemoryPanel.vue'],
];
// The always-mounted worldinfo host has no index.html v-if to extend; its
// ghost hook lives on the SFC root div itself.
const WORLDINFO_SFC = 'src/components/views/WorldInfoPanel.vue';

test('app.mjs wires the sheet-first push and the real-DOM pop into the currentView watcher', async () => {
    const app = await read('src/modules/app.mjs');
    // Wide screens and running generations force 'none' (chat root must never
    // move while output streams).
    assert.match(app, /const direction = \(wide \|\| isGenerating\.value \|\| isRemoteGenerating\.value\)\s*\? 'none'\s*: pageTransitionFor\(from, to, stackTop\);/);
    // Push holds the origin; pop holds the leaver plus a stacked detail.
    assert.match(app, /pageOriginHold\.value = direction === 'push'\s*\? \[from\]\s*: \[from, \.\.\.\(isTabRoot\(to\) \? \[\] : \[to\]\)\];/);
    // The ghost slides the real leaving element out.
    assert.match(app, /classList\.add\('page-out-pop'\)/);
    // Coexisting participants must park absolutely for the window, else the
    // flex container squeezes both to half height (2026-12-02 finding). The
    // marker MUST be a reactive binding, not classList: Vue's class patching
    // rewrites the whole attribute after the view flip and would wipe an
    // imperatively added class before the slide even starts.
    assert.match(app, /const pageTransitioning = ref\(false\);/);
    assert.match(app, /pageTransitioning\.value = true;/);
    assert.match(app, /pageTransitioning\.value = false;/);
    // The panel lifecycle (hold -> reveal -> done) is a REACTIVE class
    // function: the hold-release patch rewrites the panel's class attribute
    // and would wipe any imperative class added in the same frame (2026-12-02
    // round 2).
    assert.match(app, /const pageEnterFx = reactive\(\{ view: null, phase: null \}\);/);
    assert.match(app, /const pageEnterFxClass = \(view\) => \{[\s\S]{0,300}'page-enter-hold', reveal: 'page-in-reveal', done: 'page-in-done'/);
    assert.match(app, /pageEnterFx\.view = to;\s*\n\s*pageEnterFx\.phase = 'hold';/);
    // SHEET FIRST: the empty opaque sheet starts sliding in the watcher
    // itself - the slide no longer waits for the chunk, the mount or two
    // painted frames, so its smoothness cannot inherit the load's jank.
    assert.match(app, /const pageSheet = reactive\(\{ phase: '' \}\);/);
    assert.match(app, /pageEnterFx\.view = to;\s*\n\s*pageEnterFx\.phase = 'hold';\s*\n\s*pageSheet\.phase = 'slide';/);
    assert.doesNotMatch(app, /requestAnimationFrame\(arm\)/, 'the arm-wait loop is gone: the slide must not wait for the panel');
    assert.doesNotMatch(app, /rph-page-pending/, 'the pending gate is gone with it');
    // The sheet lands: settle it, then reveal only after the panel has
    // PAINTED - wait for the element, then two frames of layout+paint,
    // capped at 3s. A timer-driven reveal would lift the sheet while a slow
    // phone is still laying out the chat subtree: blank wallpaper (2026-12-03
    // device finding). An early-armed push spent the slide budget while the
    // loads ran (sheet started at the tap), so the landing waits only the
    // remaining time, never a fresh 240ms.
    assert.match(app, /pageFxTimer = setTimeout\(\(\) => \{\s*pageSheet\.phase = 'settled';\s*const deadline = performance\.now\(\) \+ 3000;\s*const waitPaint = \(\) => \{\s*const el = shellEl\(to\);\s*if \(!el && performance\.now\(\) < deadline\) \{\s*requestAnimationFrame\(waitPaint\);\s*return;\s*\}\s*requestAnimationFrame\(\(\) => requestAnimationFrame\(\(\) => \{\s*pageEnterFx\.phase = 'reveal';[\s\S]{0,400}if \(to === 'chat'\) \{\s*playArmedFlight\(document\.querySelector\('\[data-page-view="chat"\] \.chat-header-avatar'\)\);\s*\}\s*pageFxTimer = setTimeout\(endPageFx, 160\);\s*\}\)\);\s*\};\s*waitPaint\(\);\s*\}, Math\.max\(0, 240 - sheetElapsed\)\);/);
    // endPageFx parks a finished transition in the done phase (binding side)
    // and lifts the sheet - even on the teardown path (rapid taps).
    assert.match(app, /if \(pageFx\.enterView && pageEnterFx\.view === pageFx\.enterView\) \{\s*pageEnterFx\.phase = 'done';/);
    assert.match(app, /pageSheet\.phase = '';\s*\n\s*pageOriginHold\.value = \[\];/);
    // Push backdrop: the held origin fades out as the sheet starts (the pages
    // are translucent over the artwork — a live origin would bleed through
    // the sheet's edges). Pop keeps its landing visible.
    assert.match(app, /const originEl = direction === 'push' \? shellEl\(from\) : null;/);
    assert.match(app, /if \(originEl\) originEl\.classList\.add\('page-origin-out'\);/);
    assert.match(app, /if \(pageFx\.originEl\) pageFx\.originEl\.classList\.remove\('page-origin-out'\);/);
    // Pop's ghost is the real leaving element and its landing is already
    // mounted: nothing waits, wall-clock release at 380ms.
    assert.match(app, /pageFxTimer = setTimeout\(endPageFx, 380\);/);
    // The template must see the hold flags and the sheet state.
    assert.match(app, /isRootTextFocused, pageOriginHold, pageTransitioning, pageEnterFxClass, pageSheet, showDescriptionPanel/);
});

test('the push is armed at the tap: early sheet, consumed landing, aborted retract', async () => {
    const app = await read('src/modules/app.mjs');
    const cardOps = await read('src/composables/useCardOperations.mjs');
    const css = await read('assets/css/styles.css');
    // 2026-12-03 device finding: tap -> sheet-start was the whole load
    // latency (915ms on a 90-floor conversation) because selectCharacter
    // flips currentView only AFTER the native reads and the markdown render.
    // The push is now ARMED at commit time: the empty sheet slides within a
    // frame of the tap and the loads happen underneath it. This completes
    // the sheet-first principle - the load can delay neither the animation's
    // smoothness NOR its start.
    assert.match(app, /const beginEarlyPagePush = \(to\) => \{[\s\S]{0,500}pageSheet\.phase = 'slide';/);
    // Guards mirror the watcher: never armed on wide screens, during
    // generation, with a transition in flight, or re-arming.
    assert.match(app, /if \(pageTransitioning\.value \|\| currentView\.value === to \|\| earlyPagePush\.to\s*\n?\s*\|\| wide \|\| isGenerating\.value \|\| isRemoteGenerating\.value\) return false;/);
    // The watcher consumes the armed push at the flip: the landing timer
    // waits only the slide's REMAINING time (the sheet usually long landed).
    assert.match(app, /const early = earlyPagePush\.to === to;\s*\n\s*const sheetElapsed = early \? performance\.now\(\) - earlyPagePush\.startedAt : 0;\s*\n\s*if \(early\) earlyPagePush\.to = null;/);
    // A flip that will not land the armed push (diverted navigation, or the
    // direction resolved as 'none'/'pop') retracts it - the sheet must never
    // sit landed over an unrevealed page.
    assert.match(app, /if \(earlyPagePush\.to && \(to !== earlyPagePush\.to \|\| direction !== 'push'\)\) \{\s*abortEarlyPagePush\(\);\s*\}/);
    // Abort: the sheet slides back out, the origin is restored, the phases
    // cleared - and the teardown only claims what is still ours. The armed
    // shared-element flight is dropped with it (continuity spec, 2026-12-04).
    assert.match(app, /const abortEarlyPagePush = \(\) => \{[\s\S]{0,900}pageSheet\.phase = 'retract';/);
    assert.match(app, /if \(pageSheet\.phase === 'retract'\) \{\s*pageSheet\.phase = '';\s*\n?\s*pageTransitioning\.value = false;\s*\}/);
    // selectCharacter arms right after the busy/char guards (before the
    // first native read) and retracts on read failure.
    assert.match(cardOps, /beginEarlyPagePush\?\.\('chat'\);/);
    assert.match(cardOps, /abortEarlyPagePush\?\.\(\);\s*\n\s*console\.error\('Error loading chat history:', error\);/);
    // The retract is a real animation, killed under reduced motion.
    assert.match(css, /\.page-sheet--retract \{[^}]*animation: page-push-retract 0\.26s var\(--motion-standard\) both;[^}]*will-change: transform;/);
    assert.match(css, /@keyframes page-push-retract \{\s*to \{ transform: translateX\(100%\); \}\s*\}/);
});

test('index.html holds every view that can push or ghost, hooks its root, and mounts the sheet', async () => {
    const index = await read('index.html');
    // Every async detail panel carries the three-phase reactive binding: a
    // late chunk mount stays invisible (hold), fades in under the landed
    // sheet (reveal), and pins the cascade after settling (done) — all
    // patch-proof.
    for (const [tag, view] of PANEL_VIEWS) {
        assert.match(index, new RegExp(`<${tag} v-if="currentView === '${view}' \\|\\| pageOriginHold\\.includes\\('${view}'\\)" data-page-view="${view}" :class="pageEnterFxClass\\('${view}'\\)">`),
            `${tag} must carry the pageEnterFxClass binding`);
    }
    // v-show roots: home / workshop / ext stay painted under a push; the chat
    // is the only v-show DETAIL, so it also carries the hold/reveal hook.
    assert.match(index, /v-show="currentView === 'home' \|\| pageOriginHold\.includes\('home'\)"/);
    assert.match(index, /v-show="currentView === 'workshop' \|\| pageOriginHold\.includes\('workshop'\)"/);
    assert.match(index, /v-show="currentView === 'ext' \|\| pageOriginHold\.includes\('ext'\)"/);
    assert.match(index, /v-show="currentView === 'chat' \|\| pageOriginHold\.includes\('chat'\)" class="chat-view-root chat-shell flex h-full relative" data-page-view="chat" :class="pageEnterFxClass\('chat'\)">/);
    // The transition marker rides the reactive class binding (classList would
    // be wiped by Vue's class patch on the render after the view flip).
    assert.match(index, /:class="\{ 'has-tab-bar': isTabRootView, 'is-page-transitioning': pageTransitioning \}"/);
    // The shell sheet is a direct child of .app-views so the transition
    // window parks it full-size like every other participant.
    assert.match(index, /<div v-show="pageSheet\.phase" class="page-sheet" :class="'page-sheet--' \+ pageSheet\.phase"><\/div>/);
});

test('every panel root keeps its content painted while held', async () => {
    for (const [, view, file] of PANEL_VIEWS) {
        const src = await read(file);
        const rootOpen = src.indexOf(`v-if="currentView === '${view}' || pageOriginHold.includes('${view}')"`);
        const templateAt = src.indexOf('<template>');
        assert.ok(rootOpen > templateAt, `${file} root v-if must carry the pageOriginHold escape`);
        assert.equal(src.indexOf(`v-if="currentView === '${view}'"`), -1,
            `${file} must not keep an un-held root v-if`);
    }
    // The always-mounted worldinfo host carries its ghost hook on the root div.
    const worldinfo = await read(WORLDINFO_SFC);
    assert.match(worldinfo, /v-if="currentView === 'worldinfo' \|\| pageOriginHold\.includes\('worldinfo'\)" data-page-view="worldinfo" class="management-view"/);
});

test('styles.css gates the transition below 1024px with reduced-motion coverage', async () => {
    const css = await read('assets/css/styles.css');
    // The transition window parks every view absolutely — two height:100%
    // flex children would squeeze each to half the container otherwise. The
    // marker class arrives via the reactive :class binding on .app-views.
    assert.match(css, /\.app-views\.is-page-transitioning > \* \{\s*position: absolute;\s*top: 0;\s*right: 0;\s*bottom: 0;\s*left: 0;\s*\}/);
    assert.match(css, /\.page-enter-hold \{\s*opacity: 0;\s*animation: none;\s*\}/);
    // Push backdrop: the held origin fades out under the sliding sheet
    // (translucent design would otherwise bleed the origin through).
    assert.match(css, /\.page-origin-out \{\s*animation: page-origin-fade var\(--motion-fast\) ease-out both;\s*\}/);
    assert.match(css, /@keyframes page-origin-fade \{\s*to \{ opacity: 0; \}\s*\}/);
    // page-in-done pins animation to none on the settled page so the mount
    // fadeIn never restarts (animation-name none->fadeIn = the flash).
    assert.match(css, /\.page-in-done \{\s*animation: none;\s*will-change: auto;\s*\}/);
    // The sheet is the mover: empty, opaque, GPU-only - constant smoothness.
    assert.match(css, /\.page-sheet \{[\s\S]{0,300}background: rgb\(var\(--bg-surface\) \/ 0\.97\);/);
    assert.match(css, /\.page-sheet--slide \{[^}]*animation: page-push 0\.26s var\(--motion-standard\) both;[^}]*will-change: transform;/);
    // The panel reveals in place under the landed sheet.
    assert.match(css, /\.page-in-reveal \{\s*animation: page-reveal 0\.12s ease-out both;\s*\}/);
    assert.match(css, /\.page-out-pop \{[^}]*position: absolute;[^}]*pointer-events: none;[^}]*animation: page-pop 0\.26s var\(--motion-standard\) both;/);
    // Reduced motion: the sheet appears in place (still masking the load
    // window), the reveal becomes an instant swap, and a retracting sheet
    // snaps away instead of animating.
    assert.match(css, /@media \(max-width: 1023\.98px\) and \(prefers-reduced-motion: reduce\) \{\s*\.page-in-push,\s*\.page-out-pop,\s*\.page-origin-out,\s*\.page-sheet--slide,\s*\.page-sheet--retract,\s*\.page-in-reveal \{\s*animation: none !important;\s*will-change: auto !important;/);
    assert.match(css, /@keyframes page-push \{\s*from \{ transform: translateX\(100%\); \}\s*\}/);
    assert.match(css, /@keyframes page-pop \{\s*to \{ transform: translateX\(100%\); \}\s*\}/);
    assert.match(css, /@keyframes page-reveal \{\s*from \{ opacity: 0; \}\s*\}/);
});
