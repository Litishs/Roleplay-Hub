// Contract tests for the narrow-screen tab shell (2026-11-23).
//
// The navigation model is a pure module (src/modules/tab-navigation.mjs) wired
// into app.mjs through a single watcher on currentView. These tests pin both
// the rules and the wiring, so a refactor cannot silently change where Back
// lands. Design record: documents/移动端底部标签栏导航工程方案.md.

import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { sep } from 'node:path';
import test from 'node:test';
import { NAV_STACK_LIMIT, TAB_ORDER, isTabRoot, pageTransitionFor, recordViewChange, tabOfView, tabSlideDirection } from '../src/modules/tab-navigation.mjs';

const ROOT = new URL('../', import.meta.url);
const read = async (path) => (await readFile(new URL(path, ROOT), 'utf8')).replace(/\r\n/g, '\n');

test('every view belongs to exactly one of the four tabs', () => {
  assert.deepEqual([...TAB_ORDER], ['home', 'ext', 'workshop', 'settings']);
  const expected = {
    home: ['home', 'chat', 'characters'],
    workshop: ['workshop', 'generator', 'square', 'novel'],
    // 2026-12-28: 用量统计 joined 扩展, so Back from it pops to that hub.
    ext: ['ext', 'memory', 'presets', 'worldinfo', 'regex', 'uitemplates', 'tools', 'plugins', 'usage'],
    settings: ['settings', 'apiconfig']
  };
  for (const [tab, views] of Object.entries(expected)) {
    for (const view of views) assert.equal(tabOfView(view), tab, `${view} belongs to ${tab}`);
  }
  for (const tab of TAB_ORDER) assert.ok(isTabRoot(tab), `${tab} is a tab root`);
  assert.equal(isTabRoot('chat'), false, 'the chat is a detail view');
  assert.equal(tabOfView('unknown-view'), 'home', 'an unmapped view falls back to 会话');
});

test('opening a detail view records the page it was opened from', () => {
  assert.deepEqual(recordViewChange([], 'ext', 'presets'), [{ view: 'presets', from: 'ext' }]);

  const opened = [{ view: 'chat', from: 'home' }];
  assert.deepEqual(
    recordViewChange(opened, 'chat', 'characters'),
    [{ view: 'chat', from: 'home' }, { view: 'characters', from: 'chat' }],
    'a detail opened from another detail stacks on top of it'
  );
});

test('landing on a tab root clears the stack and a no-op change keeps it', () => {
  const stack = [{ view: 'chat', from: 'home' }, { view: 'characters', from: 'chat' }];
  assert.deepEqual(recordViewChange(stack, 'characters', 'home'), []);
  assert.equal(recordViewChange(stack, 'characters', 'characters'), stack, 'same view returns the same array');
});

test('pageTransitionFor picks the slide direction for the narrow-screen page transition', () => {
  // Tab roots sit side by side — never slide between them.
  for (const [a, b] of [['home', 'settings'], ['settings', 'workshop'], ['ext', 'home'], ['workshop', 'settings']]) {
    assert.equal(pageTransitionFor(a, b), 'none', `${a} -> ${b} is a tab switch`);
  }
  // Into any detail view pushes from the right.
  for (const [a, b] of [['home', 'characters'], ['home', 'chat'], ['settings', 'apiconfig'],
    ['workshop', 'generator'], ['ext', 'presets'], ['chat', 'worldinfo']]) {
    assert.equal(pageTransitionFor(a, b), 'push', `${a} -> ${b} enters a detail`);
  }
  // Back to the detail's own tab root pops.
  assert.equal(pageTransitionFor('characters', 'home'), 'pop');
  assert.equal(pageTransitionFor('generator', 'workshop'), 'pop');
  assert.equal(pageTransitionFor('apiconfig', 'settings'), 'pop');
  // Landing on a DIFFERENT tab's root is a tab switch, not a back.
  assert.equal(pageTransitionFor('regex', 'settings'), 'none');
  assert.equal(pageTransitionFor('presets', 'home'), 'none');
  // detail -> detail is ambiguous from the pair alone: forward it is a push,
  // a stacked Back lands on the stack top and pops.
  assert.equal(pageTransitionFor('characters', 'chat', null), 'push');
  assert.equal(pageTransitionFor('worldinfo', 'chat', 'chat'), 'pop');
  assert.equal(pageTransitionFor('worldinfo', 'chat', 'characters'), 'push');
  assert.equal(pageTransitionFor('square', 'generator', 'generator'), 'pop');
  assert.equal(pageTransitionFor('chat', 'chat'), 'none');
});

test('returning to the entry underneath does not record a second time', () => {
  // goBack() pops first, then changes the view: the watcher sees `to` as the
  // new top entry and must leave the stack alone.
  const afterPop = [{ view: 'chat', from: 'home' }];
  assert.equal(recordViewChange(afterPop, 'characters', 'chat'), afterPop);
});

test('a lateral jump from an unrelated page restarts from the real origin', () => {
  const stale = [{ view: 'presets', from: 'ext' }];
  assert.deepEqual(recordViewChange(stale, 'chat', 'tools'), [{ view: 'tools', from: 'chat' }]);
});

test('the stack is capped so sidebar jumps cannot grow it without bound', () => {
  let stack = [];
  let view = 'home';
  for (let index = 0; index < NAV_STACK_LIMIT + 5; index += 1) {
    const next = `detail-${index}`;
    stack = recordViewChange(stack, view, next);
    view = next;
  }
  assert.equal(stack.length, NAV_STACK_LIMIT);
  assert.equal(stack[0].view, 'detail-5', 'the oldest origin is dropped first');
  assert.equal(stack[stack.length - 1].view, `detail-${NAV_STACK_LIMIT + 4}`);
});

test('chat → character manager → chat keeps a walkable history', () => {
  // selectCharacter() writes currentView directly, so the second chat is a new
  // entry on top of the manager, not a jump back to the first one.
  let stack = recordViewChange([], 'home', 'chat');
  stack = recordViewChange(stack, 'chat', 'characters');
  stack = recordViewChange(stack, 'characters', 'chat');
  assert.deepEqual(stack.map((entry) => entry.view), ['chat', 'characters', 'chat']);
  assert.deepEqual(stack.map((entry) => entry.from), ['home', 'chat', 'characters']);
});

test('app.mjs maintains the Back stack through one watcher on currentView', async () => {
  const app = await read('src/modules/app.mjs');
  // pageTransitionFor joined the import with the P2 page transitions
  // (2026-12-01); tabSlideDirection joined it with the tab micro slide
  // (2026-12-03).
  assert.match(app, /import \{ isTabRoot, pageTransitionFor, recordViewChange, tabOfView, tabSlideDirection \} from '\.\/tab-navigation\.mjs';/);
  // The pre-change stack top disambiguates a stacked Back from a forward
  // lateral jump, so it is read BEFORE recordViewChange appends the new view.
  assert.match(app, /watch\(currentView, \(to, from\) => \{[\s\S]{0,800}const stackTop = navStack\.value\[navStack\.value\.length - 1\]\?\.view \?\? null;\s*navStack\.value = recordViewChange\(navStack\.value, from, to\);/);
  assert.match(app, /const goBack = \(\) => \{[\s\S]{0,200}currentView\.value = entry \? entry\.from : tabOfView\(currentView\.value\);/);
  assert.match(app, /const switchTab = tab => \{\s*navStack\.value = \[\];\s*currentView\.value = tab;\s*\};/);
  assert.match(app, /const isTabRootView = computed\(\(\) => isTabRoot\(currentView\.value\)\);/);
  assert.match(app, /const activeTab = computed\(\(\) => tabOfView\(currentView\.value\)\);/);

  // Templates reach the helpers through the shared app context. Everything the
  // tab bar reads must really travel through it: a flag that is declared and
  // consumed but never exposed fails silently (isRootTextFocused did, and the
  // bar stopped hiding for the keyboard until a browser run caught it).
  const ctxStart = app.indexOf('const __ctx = {');
  assert.ok(ctxStart > 0, 'app context object must exist');
  const ctx = app.slice(ctxStart, app.indexOf('\n        };', ctxStart));
  assert.ok(ctx.length > 1000, 'app context object must have a body');
  const tabBar = await read('src/components/common/BottomTabBar.vue');
  const readByTabBar = [...new Set(tabBar.slice(0, tabBar.indexOf('<script>'))
    .match(/\bisTabRootView\b|\bisRootTextFocused\b|\bactiveTab\b|\bswitchTab\b|\bgoBack\b/g) || [])];
  assert.ok(readByTabBar.includes('isRootTextFocused'), 'the tab bar reads the text-focus flag');
  for (const name of ['goBack', ...readByTabBar]) {
    assert.match(ctx, new RegExp(`\\b${name}\\b`), `app context must expose ${name}`);
  }
});

test('nav state is declared in useUiState', async () => {
  const uiState = await read('src/composables/useUiState.mjs');
  assert.match(uiState, /const navStack = ref\(\[\]\);/);
  assert.match(uiState, /const isRootTextFocused = ref\(false\);/);
  const returned = uiState.slice(uiState.indexOf('return {'));
  assert.match(returned, /\bnavStack,/, 'navStack must be returned by the composable');
  assert.match(returned, /\bisRootTextFocused,/, 'isRootTextFocused must be returned by the composable');
});

test('system back walks overlays, fullscreen and detail views before leaving a tab', async () => {
  const app = await read('src/modules/app.mjs');
  assert.match(
    app,
    /if \(dismissTopOverlayForBack\(\)\) return;[\s\S]{0,400}isChatFullscreen\.value\) \{[\s\S]{0,200}toggleChatFullscreen\(\);[\s\S]{0,200}!isTabRoot\(currentView\.value\)\) \{[\s\S]{0,200}goBack\(\);[\s\S]{0,200}switchTab\('home'\);[\s\S]{0,200}minimizeApp\(\);/,
    'order must be: overlay stack → fullscreen → goBack() → 会话 tab → minimize'
  );
  assert.doesNotMatch(app, /currentView\.value = 'home';\s*\} else \{\s*await nativeApp\.minimizeApp\(\)/,
    'detail views must no longer jump straight to 会话');
});

test('a focused text field on a tab-root page hides the tab bar', async () => {
  const app = await read('src/modules/app.mjs');
  assert.match(app, /const handleRootTextFocusIn = \(event\) => \{[\s\S]{0,300}isRootTextFocused\.value = true;/);
  assert.match(app, /const handleRootTextFocusOut = \(\) => \{[\s\S]{0,300}isRootTextFocused\.value = false;/);
  assert.match(app, /document\.addEventListener\('focusin', handleRootTextFocusIn\);/);
  assert.match(app, /document\.addEventListener\('focusout', handleRootTextFocusOut\);/);
  assert.match(app, /document\.removeEventListener\('focusin', handleRootTextFocusIn\);/);
  assert.match(app, /document\.removeEventListener\('focusout', handleRootTextFocusOut\);/);
  // Only text entry counts: tapping a button or a switch must not hide the bar.
  assert.match(app, /ROOT_TEXT_INPUT_SELECTOR = '[^']*input:not\(\[type="checkbox"\]\)[^']*textarea[^']*contenteditable/);
});

test('index.html wraps the views in one box and mounts the tab shell', async () => {
  const html = await read('index.html');
  // P2 added the is-page-transitioning marker to this binding (2026-12-02).
  assert.match(html, /<div class="app-views flex-1 min-h-0 flex flex-col relative" :class="\{ 'has-tab-bar': isTabRootView, 'is-page-transitioning': pageTransitioning \}">/);
  const viewsStart = html.indexOf('<div class="app-views');
  const viewsEnd = html.indexOf('</div>', html.indexOf('<extensions-hub-panel'));
  const bar = html.indexOf('<bottom-tab-bar></bottom-tab-bar>');
  assert.ok(viewsStart > 0 && viewsEnd > viewsStart && bar > viewsEnd, 'the tab bar must come after the views box');
  // The tab roots stay mounted like the home view, so a detail view can later
  // slide in over a root that is still painted.
  // The P2 page transitions extend these conditions with pageOriginHold so a
  // push can slide over the still-painted hub (motion plan, 2026-12-01).
  assert.match(html, /<workshop-hub-panel v-show="currentView === 'workshop' \|\| pageOriginHold\.includes\('workshop'\)"><\/workshop-hub-panel>/);
  assert.match(html, /<extensions-hub-panel v-show="currentView === 'ext' \|\| pageOriginHold\.includes\('ext'\)"><\/extensions-hub-panel>/);
  assert.ok(html.indexOf(`<div v-show="currentView === 'home' || pageOriginHold.includes('home')"`) > viewsStart, 'the home view lives inside the views box');
  assert.match(html, /<side-nav><\/side-nav>/, 'wide screens keep the left sidebar');
});

test('the tab bar shows the four tabs in order, only on tab roots', async () => {
  const bar = await read('src/components/common/BottomTabBar.vue');
  assert.match(bar, /v-show="isTabRootView && !isRootTextFocused"/);
  // Acrylic since the 2026-11-26 review: liquid glass read as fake at this size.
  assert.match(bar, /class="bottom-tab-bar rph-glass rph-acrylic" aria-label="主导航"/);
  assert.match(bar, /@click="switchTab\(tab\.id\)"/);
  assert.match(bar, /:aria-current="activeTab === tab\.id \? 'page' : undefined"/);
  assert.match(bar, /import \{ TAB_ORDER \} from "\.\.\/\.\.\/modules\/tab-navigation\.mjs";/);
  assert.match(bar, /const tabs = TAB_ORDER\.map\(id => \(\{ id, \.\.\.TAB_META\[id\] \}\)\);/);
  // TAB_META is a lookup map; the visible order comes from TAB_ORDER (asserted
  // above), so every tab id needs a label and icon there.
  const labels = [...bar.matchAll(/^ {4}(home|workshop|ext|settings): \{\n\s+label: '([^']+)'/gm)].map((match) => `${match[1]}=${match[2]}`);
  assert.deepEqual(labels, ['home=会话', 'workshop=工坊', 'ext=扩展', 'settings=设置']);
  // Since 2026-11-27 the active tab fills its icon (no per-tab pill paint).
  // Continuity spec §2g (2026-12-04) adds one shared sliding capsule behind
  // the icons; the old slider naming stays retired — the capsule carries the
  // position as a CSS custom property, not a JS-tracked pixel position.
  assert.doesNotMatch(bar, /bottom-tab__slider|activeIndex/, 'the slider naming stays retired');
  assert.match(bar, /bottom-tab__capsule/, 'the shared selected-capsule exists');
  assert.match(bar, /'--tab-capsule-index': capsuleIndex/, 'the capsule position is a CSS custom property');
  assert.match(bar, /'is-traveling': capsuleTraveling/, 'the squash window rides the tab switch');
  assert.match(bar, /aria-hidden="true"/, 'the capsule is decoration, hidden from the tree');
});

const entryOrder = (source) => [...source.matchAll(/view: '([a-z]+)', label: '([^']+)'/g)].map((match) => match[1]);

test('the 扩展 tab lists the seven destinations in the chosen order', async () => {
  const hub = await read('src/components/views/ExtensionsHubPanel.vue');
  assert.match(hub, /v-show="currentView === 'ext'" class="management-view tab-hub-view"/);
  assert.match(hub, /<settings-page-header title="扩展" :back="false">[\s\S]{0,700}<template #icon>[\s\S]{0,700}<\/settings-page-header>/);
  // 2026-11-24 follow-up: each entry is its own card instead of one shared
  // settings panel with dividers. P4 adds the stagger batch to the container.
  assert.match(hub, /<div class="tab-hub-cards" :class="\{ 'stagger-batch': staggerOpen \}" @animationend="endStaggerOnLast\(\$event\)" @animationstart\.capture="endStaggerOnStart">/);
  assert.match(hub, /class="tab-hub-row-card"/);
  assert.doesNotMatch(hub, /settings-group-card/, '扩展 no longer shares one card');
  assert.match(hub, /@click="currentView = entry\.view"/);
  const list = hub.slice(hub.indexOf('const ENTRIES = ['), hub.indexOf('];', hub.indexOf('const ENTRIES = [')));
  // 2026-12-28: 用量统计 moved here from the settings data group and closes
  // the list, so the maintainer's order of the six original rows is intact.
  assert.deepEqual(entryOrder(list), ['memory', 'presets', 'worldinfo', 'regex', 'uitemplates', 'tools', 'usage']);
  // The drawer's status cues move with their entries.
  assert.match(hub, /entry\.view === 'memory' && memoryMigrationBadge/);
  assert.match(hub, /entry\.view === 'uitemplates' && uiTemplateUpdateStatus\.state === 'running'/);
  // Every other row reports live state instead of a placeholder: the count or
  // name comes from the same state the detail page renders.
  for (const source of ['ctx.memoryTocEntries', 'ctx.presetGroups', 'ctx.worldInfo',
    'ctx.regexScripts', 'ctx.currentUiTemplates', 'ctx.activeTools', 'ctx.tokenUsageHistory']) {
    assert.ok(hub.includes(source), `the hub status reads ${source}`);
  }
  assert.match(hub, /v-else class="tab-hub-status__text">\{\{ statusFor\(entry\.view\) \}\}<\/span>/);
  // The plugin marketplace stays behind the same flag as the sidebar's entry,
  // and is appended only while that flag is on.
  assert.match(hub, /const pluginsMarketEnabled = false;/);
  assert.match(hub, /const entries = pluginsMarketEnabled \? \[\.\.\.ENTRIES, PLUGIN_ENTRY\] : ENTRIES;/);
  assert.doesNotMatch(hub, /text-(red|green|amber|emerald|rose|violet|sky)-\d/, 'icons stay monochrome');
});

test('the 工坊 tab lists the three online workshops as separate cards', async () => {
  const hub = await read('src/components/views/WorkshopHubPanel.vue');
  assert.match(hub, /v-show="currentView === 'workshop'" class="management-view tab-hub-view"/);
  assert.match(hub, /<settings-page-header title="工坊" :back="false">[\s\S]{0,700}<template #icon>[\s\S]{0,700}<\/settings-page-header>/);
  // Reference 2026-11-24: one card per workshop, each with its tinted icon
  // tile, instead of the single settings card used by 扩展.
  assert.match(hub, /<div class="tab-hub-cards" :class="\{ 'stagger-batch': staggerOpen \}" @animationend="endStaggerOnLast\(\$event\)" @animationstart\.capture="endStaggerOnStart">/);
  assert.match(hub, /class="tab-hub-card" :style="\{ '--stagger-i': i \}" @click="currentView = entry\.view"/);
  assert.match(hub, /class="tab-hub-card__icon"/);
  assert.deepEqual(entryOrder(hub), ['generator', 'square', 'novel']);
});

test('hub panels register the page header they use locally', async () => {
  // The root app's `components` option only resolves the root template. A panel
  // that writes <settings-page-header> without importing it renders no title
  // (and logs a Vue warning) — caught in the browser on 2026-11-24.
  for (const file of ['WorkshopHubPanel', 'ExtensionsHubPanel']) {
    const hub = await read(`src/components/views/${file}.vue`);
    assert.match(hub, /import SettingsPageHeader from "\.\.\/common\/SettingsPageHeader\.vue";/, `${file} imports the header`);
    assert.match(hub, /components: \{ SettingsPageHeader \}/, `${file} registers the header`);
  }
});

test('the tab shell components are registered synchronously', async () => {
  const app = await read('src/modules/app.mjs');
  for (const name of ['BottomTabBar', 'WorkshopHubPanel', 'ExtensionsHubPanel']) {
    // eslint-disable-next-line no-useless-escape -- the \. escapes are consumed by the RegExp constructor, not by this string
    assert.match(app, new RegExp(`import ${name} from '\.\./components/(common|views)/${name}\.vue';`));
  }
  assert.match(app, /SideNav, BottomTabBar, WorkshopHubPanel, ExtensionsHubPanel, ToastNotification/);
  assert.match(app, /'bottom-tab-bar': BottomTabBar,/);
  assert.match(app, /'workshop-hub-panel': WorkshopHubPanel,/);
  assert.match(app, /'extensions-hub-panel': ExtensionsHubPanel,/);
});

test('SettingsPageHeader leads detail pages with a Back arrow and can drop it on roots', async () => {
  const header = await read('src/components/common/SettingsPageHeader.vue');
  assert.match(header, /<button v-if="back" type="button" @click="\$emit\('back'\)" class="settings-back-button" aria-label="返回">/);
  assert.match(header, /back: \{ type: Boolean, default: true \}/);
  assert.match(header, /emits: \['back'\]/);
});

test('styles: floating glass capsule with variable colours, dark override and view reservation', async () => {
  const css = await read('assets/css/styles.css');
  // Footprint = capsule (3.75rem) + bottom gap (0.5rem) + top air (0.5rem).
  assert.match(css, /:root \{[^}]*--tab-bar-h: 4\.75rem;/);
  assert.match(css, /:root \{[^}]*--tab-bar-capsule-h: 3\.75rem;/);
  // The base rule starts its own line; the fullscreen and dark rules also end
  // with this selector and must not be picked up instead.
  const barStart = css.search(/^ {8}\.bottom-tab-bar \{/m);
  assert.ok(barStart > 0, 'the tab bar rule must exist');
  const barBlock = css.slice(barStart, css.indexOf('}', barStart));
  // Floating dock island (2026-11-26 inset, 2026-11-27 outline): inset from the
  // edges, lifted off the bottom, 24px island corners and the dock's white
  // border + shadow, no top hairline.
  for (const declaration of ['position: absolute;', 'left: var(--tab-bar-inset);',
    'right: var(--tab-bar-inset);', 'bottom: var(--tab-bar-gap);',
    'height: var(--tab-bar-capsule-h);', 'border-radius: 1.5rem;',
    'border: 1px solid rgba(255, 255, 255, 0.4);',
    'background: var(--tab-bar-bg);', '--tab-bar-active: #2563eb;']) {
    assert.ok(barBlock.includes(declaration), `the tab bar must declare ${declaration}`);
  }
  assert.ok(!barBlock.includes('border-top:'), 'the capsule has no top hairline');
  assert.match(css, /\[data-theme='dark'\] \.bottom-tab-bar \{[\s\S]{0,300}--tab-bar-active: var\(--d-accent\);/);
  // The clearance lives INSIDE the scroll containers (2026-11-27): entries
  // slide under the floating bar and are frosted by it, like the input dock.
  assert.match(css, /\.has-tab-bar \.conversation-list__scroll,\s*\.has-tab-bar \.management-view \{\s*padding-bottom: calc\(var\(--tab-bar-h\) \+ 0\.75rem\);\s*\}/);
  assert.doesNotMatch(css, /\.app-views\.has-tab-bar \{\s*padding-bottom/, 'the box-level reservation is gone');
  assert.match(css, /@media \(min-width: 768px\) \{\s*\.bottom-tab-bar \{\s*display: none !important;/);
  assert.match(css, /\.app-native-fullscreen \.bottom-tab-bar,/);

  // Solid tier restores the pre-material strip: full width, 68px, no radius,
  // and the reservation shrinks with it so no dead gap is left.
  assert.match(css, /\[data-effects='solid'\] \.bottom-tab-bar\.rph-glass \{[\s\S]{0,240}left: 0;[\s\S]{0,240}height: 4\.25rem;/);
  assert.match(css, /\[data-effects='solid'\] \{\s*--tab-bar-h: 4\.25rem;\s*\}/);

  // The highlight block is gone (2026-11-27): the active tab fills its icon,
  // so there is no slider element and no block colour left anywhere.
  assert.doesNotMatch(css, /bottom-tab__slider/);
  assert.doesNotMatch(css, /--tab-bar-active-bg/);
  assert.match(css, /\.bottom-tab\.is-active \.bottom-tab__pill svg \{\s*fill: currentColor;\s*fill-rule: evenodd;/,
      'the active icon fills with the accent colour');
  // The real icon pill keeps its size token (it carries the press feedback).
  assert.match(css, /--tab-pill-w: 3\.75rem;\s*--tab-pill-h: 2rem;/);
  assert.match(css, /\.bottom-tab__pill \{[\s\S]{0,160}width: var\(--tab-pill-w\);[\s\S]{0,80}height: var\(--tab-pill-h\);/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{[\s\S]{0,700}\.bottom-tab \{/);
  // The active pill is still not painted per tab.
  assert.doesNotMatch(css, /\.bottom-tab\.is-active \.bottom-tab__pill \{/);
});

test('styles: the embedded Back ball is draggable and phone-only', async () => {
  const css = await read('assets/css/styles.css');
  const ballStart = css.search(/^ {8}\.embedded-back-ball \{/m);
  assert.ok(ballStart > 0, 'the back ball rule must exist');
  const ballBlock = css.slice(ballStart, css.indexOf('}', ballStart));
  for (const declaration of ['position: absolute;', 'top: 50%;', 'right: 0.75rem;',
    'width: 3.25rem;', 'height: 3.25rem;', 'border-radius: 9999px;',
    'transform: translateY(-50%);', 'touch-action: none;']) {
    assert.ok(ballBlock.includes(declaration), `the back ball must declare ${declaration}`);
  }
  assert.match(css, /\.embedded-back-ball\.is-positioned \{\s*transform: none;\s*\}/);
  assert.match(css, /\[data-theme='dark'\] \.embedded-back-ball \{[\s\S]{0,160}background: rgb\(var\(--bg-surface\) \/ 0\.94\);/);
  assert.match(css, /\.settings-link-row--narrow \{\s*display: none;\s*\}[\s\S]{0,400}\.embedded-back-ball \{\s*display: none;/);
});

test('the sidebar is desktop-only and keeps every desktop destination', async () => {
  const nav = await read('src/components/common/SideNav.vue');
  assert.match(nav, /class="app-sidebar hidden md:flex /);
  assert.doesNotMatch(nav, /mobile-overlay|closeMobileMenu|toggleMobileMenu/);
  for (const view of ['home', 'memory', 'uitemplates', 'usage', 'apiconfig', 'generator', 'square', 'novel',
    'presets', 'worldinfo', 'regex', 'tools', 'settings']) {
    assert.ok(nav.includes(`currentView = '${view}'`), `the sidebar still lists ${view}`);
  }
});

test('detail page headers lead with the shared Back helper', async () => {
  const html = await read('index.html');
  assert.match(html, /<button v-if="!isChatFullscreen" @click="goBack" aria-label="返回"/, 'chat header');
  assert.doesNotMatch(html, /icon-menu/, 'the drawer menu icon is gone');

  const list = await read('src/components/chat/ConversationList.vue');
  assert.doesNotMatch(list, /toggleMobileMenu|打开导航/, 'the home header no longer opens a drawer');

  const characters = await read('src/components/views/CharacterPanel.vue');
  assert.match(characters, /<button @click="goBack"[\s\S]{0,220}aria-label="返回">/);

  const plugins = await read('src/components/views/PluginsPanel.vue');
  assert.match(plugins, /@click="goBack" class="settings-back-button"/);

  for (const file of ['MemoryPanel', 'ToolsPanel', 'UiTemplatePanel',
    'UsageStatsPanel', 'GeneratorPanel', 'SquarePanel', 'NovelPanel']) {
    const panel = await read(`src/components/views/${file}.vue`);
    assert.match(panel, /@back="goBack"/, `${file} must handle the header's back event`);
  }
  // Pages owning drill-in sub-views route the header through their own
  // handler: sub-views close first, then the shared goBack helper.
  for (const file of ['ApiConfigPage', 'StoragePanel', 'PresetsPanel', 'RegexPanel', 'WorldInfoPanel']) {
    const panel = await read(`src/components/views/${file}.vue`);
    assert.match(panel, /@back="onHeaderBack"/, `${file} closes sub-views before leaving`);
    assert.match(panel, /goBack\??\.?\(\)/, `${file} still lands on the shared back helper`);
  }

  // 设置 is a tab root: nothing to go back to, so its title has no leading button.
  const settings = await read('src/components/views/SettingsPanel.vue');
  assert.doesNotMatch(settings, /mobile-menu-button|toggleMobileMenu/);
});

test('the embedded workshop pages use a draggable floating Back ball', async () => {
  const embedded = await read('src/components/common/EmbeddedViewContent.vue');
  assert.match(embedded, /<button type="button" ref="ball" aria-label="返回"\s*\n\s*class="embedded-back-ball"/);
  // Default position comes from CSS (right edge, vertically centred); the first
  // drag switches to explicit left/top.
  assert.match(embedded, /:class="\{ 'is-positioned': dragPosition, 'is-dragging': dragging \}"/);
  assert.match(embedded, /:style="dragPosition \? \{ left: dragPosition\.left \+ 'px', top: dragPosition\.top \+ 'px' \} : null"/);
  // Drag vs tap: movement above the threshold moves the ball; a tap emits Back.
  for (const handler of ['@pointerdown="onPointerDown"', '@pointermove="onPointerMove"',
    '@pointerup="onPointerUp"', '@pointercancel="onPointerCancel"']) {
    assert.ok(embedded.includes(handler), `the ball handles ${handler}`);
  }
  assert.match(embedded, /const DRAG_THRESHOLD = 6;/);
  assert.match(embedded, /if \(drag\.moved\) \{[\s\S]{0,160}suppressClick = true/);
  assert.match(embedded, /onClick\(\) \{[\s\S]{0,120}\$emit\('back'\)/);
  assert.match(embedded, /emits: \['load', 'back'\]/);
  assert.doesNotMatch(embedded, /'menu'/);
});

test('styles: hub rows keep their description line on phones', async () => {
  // Phones hide the description line on settings rows to keep them compact.
  // Hub rows are links whose names alone say little, so they opt back in — and
  // so do the 工坊 cards, which are not link rows.
  const css = await read('assets/css/styles.css');
  assert.match(css, /@media \(max-width: 640px\) \{[\s\S]{0,2400}\.tab-hub-view \.settings-link-row \.settings-accordion-description,\s*\.tab-hub-view \.tab-hub-card \.settings-accordion-description \{\s*display: block;/);
  // Two lines need the standard pitch; pinning it also stops the hairline
  // borders from making the rows differ by a pixel.
  assert.match(css, /@media \(max-width: 640px\) \{[\s\S]{0,2400}\.tab-hub-view \.settings-link-row \{\s*min-height: 3\.5rem;/);
  for (const file of ['WorkshopHubPanel', 'ExtensionsHubPanel']) {
    const hub = await read(`src/components/views/${file}.vue`);
    assert.match(hub, /class="settings-accordion-description">\{\{ entry\.description \}\}<\/span>/, `${file} renders a description`);
  }
});

test('styles: hub cards and status carry the reference layout in both themes', async () => {
  const css = await read('assets/css/styles.css');
  const cardStart = css.search(/^ {8}\.tab-hub-card \{/m);
  assert.ok(cardStart > 0, 'the hub card rule must exist');
  const cardBlock = css.slice(cardStart, css.indexOf('}', cardStart));
  for (const declaration of ['grid-template-columns: 2.75rem minmax(0, 1fr) 1rem;',
    'min-height: 4.75rem;', 'border-radius: var(--surface-card-radius);', 'background: var(--surface-card-bg);']) {
    assert.ok(cardBlock.includes(declaration), `the hub card must declare ${declaration}`);
  }
  // 44px tinted tile, so the workshop glyphs read as tiles rather than rows.
  assert.match(css, /\.tab-hub-card__icon \{[\s\S]{0,200}width: 2\.75rem;[\s\S]{0,60}height: 2\.75rem;/);
  assert.match(css, /\.tab-hub-card__icon \{[\s\S]{0,260}background: var\(--hub-icon-bg\);[\s\S]{0,60}color: var\(--hub-icon-fg\);/);
  // 扩展 rows are their own cards with the same shell and the same 10px gap.
  const rowCardStart = css.search(/^ {8}\.tab-hub-row-card \{/m);
  assert.ok(rowCardStart > 0, 'the 扩展 row card rule must exist');
  const rowCardBlock = css.slice(rowCardStart, css.indexOf('}', rowCardStart));
  for (const declaration of ['overflow: hidden;', 'border: 1px solid var(--surface-card-border);',
    'border-radius: var(--surface-card-radius);', 'background: var(--surface-card-bg);']) {
    assert.ok(rowCardBlock.includes(declaration), `the row card must declare ${declaration}`);
  }
  assert.match(css, /\.tab-hub-cards \{\s*display: grid;\s*gap: 0\.625rem;\s*\}/);
  // Right-hand status text: bold, single line, and ellipsised so a long custom
  // preset group name cannot widen the row.
  const statusStart = css.search(/^ {8}\.tab-hub-status__text \{/m);
  assert.ok(statusStart > 0, 'the status rule must exist');
  const statusBlock = css.slice(statusStart, css.indexOf('}', statusStart));
  for (const declaration of ['max-width: 7rem;', 'font-weight: 700;', 'text-overflow: ellipsis;', 'white-space: nowrap;']) {
    assert.ok(statusBlock.includes(declaration), `the status must declare ${declaration}`);
  }
  // Accent and surfaces are variables; dark mode swaps values only.
  assert.match(css, /\.tab-hub-view \{[\s\S]{0,300}--hub-icon-bg: rgba\(59, 130, 246, 0\.12\);/);
  assert.match(css, /\[data-theme='dark'\] \.tab-hub-view \{[\s\S]{0,300}--hub-icon-fg: var\(--d-accent\);/);
  assert.match(css, /\[data-theme='dark'\] \{[\s\S]{0,1900}--surface-card-bg: #1a1a1a;/);
});

test('styles: the back arrow is a 44px target and no drawer rule survives', async () => {
  const css = await read('assets/css/styles.css');
  const start = css.search(/^ {8}\.settings-back-button \{/m);
  assert.ok(start > 0, 'the back button rule must exist');
  const block = css.slice(start, css.indexOf('}', start));
  assert.match(block, /width: 2\.75rem;/);
  assert.match(block, /height: 2\.75rem;/);
  assert.match(css, /@media \(min-width: 768px\) \{[\s\S]{0,400}\.settings-back-button \{\s*display: none;/);
  assert.match(css, /\[data-theme='dark'\] \.settings-back-button \{/);
  assert.doesNotMatch(css, /\.mobile-overlay|\.mobile-sidebar-open|\.mobile-menu-button/);
});

test('nothing of the drawer is left in the app sources', async () => {
  const extra = ['index.html', 'assets/css/styles.css'];
  const files = (await readdir(new URL('src/', ROOT), { recursive: true }))
    .filter((file) => /\.(vue|mjs|js)$/.test(file))
    .map((file) => `src/${String(file).split(sep).join('/')}`);
  assert.ok(files.length > 50, `expected the whole source tree, found ${files.length} files`);
  const paths = [...files, ...extra];
  const sources = await Promise.all(paths.map(read));
  const drawer = /toggleMobileMenu|closeMobileMenu|setMobileSidebarOpen|isMobileSidebarOpen|mobile-sidebar-open|mobile-overlay|mobile-menu-button/;
  for (let index = 0; index < sources.length; index += 1) {
    assert.doesNotMatch(sources[index], drawer, `${paths[index]} still references the drawer`);
  }
});

test('用量统计 lives in the 扩展 hub; the data group pairs 本机数据 with a flat 存储管理 row', async () => {
  const settings = await read('src/components/views/SettingsPanel.vue');
  // The settings footer UpdateChecker retired (2026-12-02); the group now
  // runs until the 关于 group that closes the settings stack.
  const dataGroup = settings.slice(settings.indexOf('aria-labelledby="settings-group-data"'), settings.indexOf('aria-labelledby="settings-group-about"'));
  assert.ok(dataGroup.length > 0, 'the data group must exist');
  // 2026-12-28: the usage row left the settings list for the 扩展 hub
  // (VIEW_TAB maps usage to ext). The sidebar keeps its entry on wide screens.
  assert.ok(!settings.includes(`currentView = 'usage'`), 'settings no longer links to 用量统计');
  assert.match(await read('src/components/common/SideNav.vue'), /currentView = 'usage'/, 'wide screens keep the sidebar entry');

  // 存储管理 is a peer of the 本机数据 accordion (it used to be a row inside
  // that panel): a plain link row after the accordion, shown on every width
  // because the sidebar has no twin for it.
  const triggerAt = dataGroup.indexOf('aria-controls="local-data-panel"');
  const storageAt = dataGroup.indexOf('@click="currentView = \'storage\'"');
  assert.ok(triggerAt > 0, 'the local-data accordion is in the data group');
  assert.ok(storageAt > dataGroup.indexOf('id="local-data-panel"'), 'the storage row follows the local-data accordion');
  const storageRow = dataGroup.slice(storageAt, dataGroup.indexOf('</button>', storageAt));
  assert.match(storageRow, /settings-accordion-trigger settings-link-row"/);
  assert.match(storageRow, /settings-accordion-title">存储管理</);
  assert.match(storageRow, /settings-accordion-value settings-accordion-value--wide">占用 · 清理 · 回收站</, 'the value names the page contents for phones, uncapped (styles.css --wide)');
  assert.match(await read('assets/css/styles.css'), /\.settings-accordion-trigger \.settings-accordion-value--wide \{\s*max-width: none;/);
  assert.match(storageRow, /d="M9 5l7 7-7 7"/, 'a right chevron marks it as a link, not an accordion');
  assert.equal(settings.split(`currentView = 'storage'`).length - 1, 1);
  const dataManager = await read('src/components/settings/DataManager.vue');
  assert.ok(!dataManager.includes(`currentView = 'storage'`), 'the panel no longer carries the storage row itself');

  // The panel is flat: the run log is a bare section after the backup actions
  // (spacing separates them) — no bordered card, no tinted box around the list.
  const panel = dataGroup.slice(dataGroup.indexOf('id="local-data-panel"'), dataGroup.indexOf('</section>', dataGroup.indexOf('id="local-data-panel"')));
  assert.match(panel, /<DataManager \/>\s*<section class="mt-6">/, 'the run log follows DataManager as a flat section');
  assert.ok(!panel.includes('rounded-xl border border-gray-200 bg-white p-3'), 'no bordered card inside the 本机数据 panel');
  assert.ok(!panel.includes('rounded-lg bg-gray-50 p-2.5'), 'no tinted box inside the 本机数据 panel');

  // The hide rule lives in styles.css (see the cascade note there), not as a utility.
  const css = await read('assets/css/styles.css');
  assert.match(css, /@media \(min-width: 768px\) \{[\s\S]{0,600}\.settings-link-row--narrow \{\s*display: none;/);
  assert.match(css, /\.settings-accordion \+ \.settings-link-row \{/);
  assert.match(css, /\[data-theme='dark'\] \.settings-accordion \+ \.settings-link-row \{/);
});

test('the 用量统计 page is a dashboard: time switch, KPI strip, trend chart, model breakdown, request log', async () => {
  const page = await read('src/components/views/UsageStatsPanel.vue');
  const css = await read('assets/css/styles.css');
  // 2026-12-28: the flat column of numbers became a dashboard — the shared
  // segmented switch now owns the time range (今天 / 7天 / 30天 / 全部), then a
  // four-cell KPI strip (Token / 请求 / 缓存命中率 / 平均每次), a stacked bar
  // chart over time buckets, a per-model share breakdown and the request log
  // with proportional bars. The request-type switch is hidden for now. Cards
  // come from one .usage-card recipe fed by the theme tokens, so dark mode
  // follows automatically.
  // 2027-01-01: the switch is the design-system SegmentedControl. The page
  // only feeds it the shared time filter table and takes the choice back —
  // the four-count thumb position is the component's job (ui-components).
  assert.match(page, /<SegmentedControl v-model="tokenUsageTimeFilter" :options="tokenUsageTimeFilterOptions" size="compact"\s+class="usage-time-switch" aria-label="时间范围筛选" \/>/, 'the shared SegmentedControl drives the time range from the shared filter table');
  assert.ok(!page.includes('usage-type-switch'), 'the request-type switch is gone from the page');
  assert.ok(!page.includes('主对话</button>') && !page.includes('变量分析</button>'), 'the hidden type options are not rendered');
  assert.match(page, /<section class="usage-card usage-kpi-card"/, 'the summary lives in a KPI card');
  assert.match(page, /class="usage-kpi-grid"/, 'the KPI strip is a grid');
  for (const label of ['Token', '请求', '缓存命中率', '平均每次']) {
    assert.ok(page.includes(`>${label}<`), `KPI cell ${label} exists`);
  }
  assert.match(page, /buildTokenUsageBuckets\(filteredRecords\.value, activeTimeFilter\.value\)/, 'the trend chart buckets the filtered records');
  assert.match(page, /usage-chart-bar--input/, 'stacked bars separate input');
  assert.match(page, /usage-chart-bar--output/, 'stacked bars separate output');
  assert.match(page, /buildTokenUsageModelBreakdown\(filteredRecords\.value, MODEL_LIMIT\)/, 'model breakdown aggregates by model');
  assert.match(page, /usage-breakdown-track/, 'model rows draw a share bar');
  assert.match(page, /class="usage-log-track"/, 'request rows draw an in/out bar');
  assert.match(page, /usageSummary/, 'headline figures come from the summary helper');
  // Cards draw from the token variables (light/dark follow the theme), never
  // from fixed light-only utility fills.
  assert.match(css, /\.usage-card \{[\s\S]{0,300}background: rgb\(var\(--bg-surface\)\);/);
  assert.match(css, /\.usage-kpi-grid \{[\s\S]{0,200}background: rgb\(var\(--border-gray-200\)\);/);
  assert.match(css, /\.usage-chart-grid i \{[\s\S]{0,120}border-top: 1px dashed rgb\(var\(--border-gray-200\)\);/);
  // Dark mode segmented switches are global, not scoped to settings accordions:
  // the standalone type switch (and the metric toggle) sat white on charcoal.
  assert.match(css, /\[data-theme='dark'\] \.segmented-switch \{\s*background: var\(--d-well\);/);
  assert.match(css, /\[data-theme='dark'\] \.segmented-switch__indicator \{\s*background: var\(--d-surface-3\);/);
  assert.ok(!css.includes("[data-theme='dark'] .settings-accordion .segmented-switch"), 'the accordion-scoped dark switch rules are gone');
});

test('the four tab roots share one title spec', async () => {
  const css = await read('assets/css/styles.css');
  // No per-root font-size override: 20px (mobile) / 24px (desktop) comes from
  // SettingsPageHeader and the home header classes (2026-11-24 unification).
  assert.doesNotMatch(css, /\.tab-hub-view \.settings-page-header h2/);

  const home = await read('src/components/chat/ConversationList.vue');
  assert.match(home, /<h2 class="flex items-center font-bold text-gray-800 truncate text-xl md:text-2xl">/);
  assert.match(home, /class="w-6 h-6 md:w-7 md:h-7 mr-2 flex-shrink-0 text-primary-600"/);

  for (const [file, title] of [['ExtensionsHubPanel', '扩展'], ['WorkshopHubPanel', '工坊']]) {
    const hub = await read(`src/components/views/${file}.vue`);
    assert.match(hub, new RegExp(`<settings-page-header title="${title}" :back="false">[\\s\\S]{0,400}<template #icon>[\\s\\S]{0,400}w-6 h-6 md:w-7 md:h-7 mr-2 text-primary-600`), `${file} passes the shared title icon`);
  }

  const settings = await read('src/components/views/SettingsPanel.vue');
  assert.match(settings, /<h2 class="text-xl md:text-2xl font-bold text-gray-800 flex items-center">/);
  assert.match(settings, /w-6 h-6 md:w-7 md:h-7 mr-2 text-primary-600/);
});

test('tab switches get a directional micro slide, detail pairs do not', async () => {
  // 2026-12-03: the bar order is the spatial model — moving to a tab on the
  // right slides the views region in from the right (16px + fade, no P2
  // push). Detail pairs stay null: pageTransitionFor owns them.
  assert.equal(tabSlideDirection('home', 'settings'), 'fwd', 'bar order home→settings slides forward');
  assert.equal(tabSlideDirection('settings', 'home'), 'back', 'bar order settings→home slides back');
  assert.equal(tabSlideDirection('ext', 'workshop'), 'fwd', '扩展 sits left of 工坊');
  assert.equal(tabSlideDirection('settings', 'workshop'), 'back');
  assert.equal(tabSlideDirection('home', 'chat'), null, 'chat is a detail view, not a tab pair');
  assert.equal(tabSlideDirection('home', 'home'), null, 'same view is not a switch');

  const app = await read('src/modules/app.mjs');
  assert.match(app, /tabSlideDirection\(from, to\)/, 'the watcher asks the pure module for the direction');
  assert.match(app, /root\.classList\.add\('rph-tab-fx-' \+ tabDir\)/, 'the fx class rides <html> so Vue patches cannot strip it');
  assert.match(app, /!wide && !isGenerating\.value && !isRemoteGenerating\.value/, 'wide screens and running generations keep the plain swap');

  const styles = await read('assets/css/styles.css');
  assert.match(styles, /html\.rph-tab-fx-fwd \.app-views \{[\s\S]{0,120}animation: rph-tab-enter-fwd var\(--motion-base\)/, 'the region slides as one unit');
  assert.match(styles, /@media \(max-width: 1023\.98px\) and \(prefers-reduced-motion: reduce\) \{[\s\S]{0,300}rph-tab-fx-fwd \.app-views,[\s\S]{0,120}animation: none !important/, 'reduced motion kills the tab slide');
});
