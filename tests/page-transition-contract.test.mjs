// Narrow-screen page transition contract (motion plan P2, 2026-12-01).
//
// The slide keeps real DOM alive instead of cloning it (embedded workshop
// iframes and chat card iframes must not re-execute), so the counterpart view
// is held mounted through pageOriginHold while the ghost plays. These tests
// pin the wiring: the watcher in app.mjs, the hold conditions in index.html
// and every panel root, the data-page-view hooks, and the narrow-screen CSS.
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

test('app.mjs wires direction, holds and the two-frame slide into the currentView watcher', async () => {
    const app = await read('src/modules/app.mjs');
    // Wide screens and running generations force 'none' (chat root must never
    // move while output streams).
    assert.match(app, /const direction = \(wide \|\| isGenerating\.value \|\| isRemoteGenerating\.value\)\s*\? 'none'\s*: pageTransitionFor\(from, to, stackTop\);/);
    // Push holds the origin; pop holds the leaver plus a stacked detail.
    assert.match(app, /pageOriginHold\.value = direction === 'push'\s*\? \[from\]\s*: \[from, \.\.\.\(isTabRoot\(to\) \? \[\] : \[to\]\)\];/);
    // Two painted frames before the entering page moves (red line).
    assert.match(app, /requestAnimationFrame\(\(\) => requestAnimationFrame\(\(\) => \{[\s\S]{0,400}classList\.add\('page-in-push'\)/);
    // The ghost slides the real leaving element out.
    assert.match(app, /classList\.add\('page-out-pop'\)/);
    // Wall-clock release from the arm: 380ms covers the 260ms slide plus the
    // mount-fade restart window even when reduced motion kills the animation
    // (no animationend to listen for).
    assert.match(app, /pageFxTimer = setTimeout\(endPageFx, 380\);/);
    // The mount-time fadeIn is suppressed while a push is pending.
    assert.match(app, /classList\.add\('rph-page-pending'\)/);
    assert.match(app, /classList\.remove\('rph-page-pending'\)/);
    // Coexisting participants must park absolutely for the window, else the
    // flex container squeezes both to half height (2026-12-02 finding). The
    // marker MUST be a reactive binding, not classList: Vue's class patching
    // rewrites the whole attribute after the view flip and would wipe an
    // imperatively added class before the slide even starts.
    assert.match(app, /const pageTransitioning = ref\(false\);/);
    assert.match(app, /pageTransitioning\.value = true;/);
    assert.match(app, /pageTransitioning\.value = false;/);
    // The mover must wait for the async chunk instead of racing it with a
    // fixed two-frame window: detail panels mount late, and an unarmed late
    // mount plays the bare management-view fadeIn (the "flash after fully
    // expanded" defect). The wait is capped, and the whole mover lifecycle
    // (hold -> push -> done) is a REACTIVE class function — the hold-release
    // patch rewrites the panel's class attribute and wipes any imperative
    // slide class added in the same frame (2026-12-02 round 2).
    assert.match(app, /const pageEnterFx = reactive\(\{ view: null, phase: null \}\);/);
    assert.match(app, /const pageEnterFxClass = \(view\) => \{[\s\S]{0,300}'page-enter-hold', push: 'page-in-push', done: 'page-in-done'/);
    assert.match(app, /pageEnterFx\.view = to;\s*\n\s*pageEnterFx\.phase = 'hold';/);
    assert.match(app, /if \(direction === 'push' && !enterEl\) \{[\s\S]{0,300}pageWaitRaf = requestAnimationFrame\(arm\);/);
    assert.match(app, /pageEnterFx\.phase = 'push';\s*\n\s*if \(enterEl\) enterEl\.classList\.add\('page-in-push'\);/);
    // endPageFx parks a finished push in the done phase (binding side) and
    // mirrors it imperatively for unbound movers (the chat v-show root).
    assert.match(app, /if \(pageFx\.enterView && pageEnterFx\.view === pageFx\.enterView\) \{\s*pageEnterFx\.phase = 'done';/);
    // Removing page-in-push alone would restart the mount fadeIn (flash);
    // endPageFx swaps in page-in-done, which pins animation to none.
    assert.match(app, /pageFx\.enterEl\.classList\.remove\('page-in-push'\);[\s\S]{0,400}pageFx\.enterEl\.classList\.add\('page-in-done'\);/);
    // Push backdrop: the held origin fades out as the mover starts (the pages
    // are translucent over the artwork — a live origin would bleed through
    // the mover's transparent areas). Pop keeps its landing visible.
    assert.match(app, /const originEl = direction === 'push' \? shellEl\(from\) : null;/);
    assert.match(app, /if \(originEl\) originEl\.classList\.add\('page-origin-out'\);/);
    assert.match(app, /if \(pageFx\.originEl\) pageFx\.originEl\.classList\.remove\('page-origin-out'\);/);
    // Wall clock from the arm covers the slide AND the mount-fade restart.
    assert.match(app, /pageFxTimer = setTimeout\(endPageFx, 380\);/);
    // The template must see the hold flags.
    assert.match(app, /isRootTextFocused, pageOriginHold, pageTransitioning, pageEnterFxClass, showDescriptionPanel/);
});

test('index.html holds every view that can push or ghost and hooks its root', async () => {
    const index = await read('index.html');
    // Every async detail panel carries the three-phase reactive binding: a
    // late chunk mount stays invisible (hold), slides (push), and pins the
    // cascade after settling (done) — all patch-proof.
    for (const [tag, view] of PANEL_VIEWS) {
        assert.match(index, new RegExp(`<${tag} v-if="currentView === '${view}' \\|\\| pageOriginHold\\.includes\\('${view}'\\)" data-page-view="${view}" :class="pageEnterFxClass\\('${view}'\\)">`),
            `${tag} must carry the pageEnterFxClass binding`);
    }
    // v-show roots: home / workshop / ext stay painted under a push; the chat
    // is the only v-show DETAIL, so it also carries the ghost hook.
    assert.match(index, /v-show="currentView === 'home' \|\| pageOriginHold\.includes\('home'\)"/);
    assert.match(index, /v-show="currentView === 'workshop' \|\| pageOriginHold\.includes\('workshop'\)"/);
    assert.match(index, /v-show="currentView === 'ext' \|\| pageOriginHold\.includes\('ext'\)"/);
    assert.match(index, /v-show="currentView === 'chat' \|\| pageOriginHold\.includes\('chat'\)" class="chat-view-root chat-shell flex h-full relative" data-page-view="chat">/);
    // The transition marker rides the reactive class binding (classList would
    // be wiped by Vue's class patch on the render after the view flip).
    assert.match(index, /:class="\{ 'has-tab-bar': isTabRootView, 'is-page-transitioning': pageTransitioning \}"/);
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

test('styles.css gates the slide below 1024px with reduced-motion and fadeIn suppression', async () => {
    const css = await read('assets/css/styles.css');
    assert.match(css, /@media \(max-width: 1023\.98px\) \{[\s\S]{0,200}html\.rph-page-pending \.management-view \{[^}]*animation: none;/);
    // The transition window parks every view absolutely — two height:100%
    // flex children would squeeze each to half the container otherwise. The
    // marker class arrives via the reactive :class binding on .app-views.
    assert.match(css, /\.app-views\.is-page-transitioning > \* \{\s*position: absolute;\s*top: 0;\s*right: 0;\s*bottom: 0;\s*left: 0;\s*\}/);
    assert.match(css, /\.page-enter-hold \{\s*opacity: 0;\s*animation: none;\s*\}/);
    // Push backdrop: the held origin fades out under the sliding mover
    // (translucent design would otherwise bleed the origin through).
    assert.match(css, /\.page-origin-out \{\s*animation: page-origin-fade var\(--motion-fast\) ease-out both;\s*\}/);
    assert.match(css, /@keyframes page-origin-fade \{\s*to \{ opacity: 0; \}\s*\}/);
    // page-in-done MUST precede page-in-push in the file: with both present
    // the slide class has to win, and after its removal the done class keeps
    // the mount fadeIn from restarting on the settled page.
    const doneAt = css.indexOf('.page-in-done {');
    const pushAt = css.indexOf('.page-in-push {');
    assert.ok(doneAt > -1 && pushAt > doneAt, 'page-in-done must precede page-in-push');
    assert.match(css, /\.page-in-done \{\s*animation: none;\s*will-change: auto;\s*\}/);
    assert.match(css, /\.page-in-push \{[^}]*animation: page-push 0\.26s var\(--motion-standard\) both;[^}]*will-change: transform;/);
    assert.match(css, /\.page-out-pop \{[^}]*position: absolute;[^}]*pointer-events: none;[^}]*animation: page-pop 0\.26s var\(--motion-standard\) both;/);
    assert.match(css, /@media \(max-width: 1023\.98px\) and \(prefers-reduced-motion: reduce\) \{\s*\.page-in-push,\s*\.page-out-pop,\s*\.page-origin-out \{\s*animation: none !important;\s*will-change: auto !important;/);
    assert.match(css, /@keyframes page-push \{\s*from \{ transform: translateX\(100%\); \}\s*\}/);
    assert.match(css, /@keyframes page-pop \{\s*to \{ transform: translateX\(100%\); \}\s*\}/);
});
