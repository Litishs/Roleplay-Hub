// Stagger entrance contract (motion plan P4, 2026-12-01).
//
// The batch runs once per app session (shared flag module), caps at 8 items
// x 45ms, and covers exactly four surfaces — chat messages deliberately do
// not participate (40-floor mount red line + their own message-in system).
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const read = (p) => readFile(new URL(`../${p}`, import.meta.url), 'utf8');

test('stagger CSS caps the run at 8 items x 45ms with the token pair', async () => {
  const css = await read('assets/css/styles.css');
  assert.match(css, /\.stagger-batch > \* \{\s*animation: stagger-item-in var\(--motion-base\) var\(--motion-standard\) both;\s*animation-delay: calc\(min\(var\(--stagger-i, 0\), 8\) \* 45ms\);\s*\}/);
  assert.match(css, /@keyframes stagger-item-in \{\s*from \{ opacity: 0; transform: translateY\(0\.5rem\); \}\s*\}/);
  // Whole batch skips under reduced motion (P0 kill list).
  assert.match(css, /\.timeline-tool-title-flow,\s*\.stagger-batch > \*,/);
});

test('the shared flag module closes the window after the first mount', async () => {
  const mod = await read('src/modules/stagger-entrance.mjs');
  assert.match(mod, /export const staggerWindowOpen/);
  assert.match(mod, /export const endStaggerWindow/);
});

test('the four surfaces mount the batch once with per-item indices', async () => {
  const list = await read('src/components/chat/ConversationList.vue');
  assert.match(list, /import \{ endStaggerWindow, staggerWindowOpen \} from "\.\.\/\.\.\/modules\/stagger-entrance\.mjs";/);
  assert.match(list, /\{ 'stagger-batch': staggerOpen \}/);
  assert.match(list, /v-for="\(\w+, i\) in visibleConversations"/);
  assert.match(list, /:style="\{ '--stagger-i': i \}"/);
  assert.match(list, /@animationend="endStaggerOnLast\(\$event\)"/);
  assert.match(list, /setTimeout\(endStagger, 700\)/);

  const workshop = await read('src/components/views/WorkshopHubPanel.vue');
  assert.match(workshop, /\{ 'stagger-batch': staggerOpen \}/);
  assert.match(workshop, /v-for="\(\w+, i\) in entries"/);
  assert.match(workshop, /:style="\{ '--stagger-i': i \}"/);

  const settings = await read('src/components/views/SettingsPanel.vue');
  assert.match(settings, /settings-stack" :class="\{ 'stagger-batch': staggerOpen \}"/);
  // Hand-written groups carry hardcoded indices 0..3.
  for (const [group, idx] of [['account', 0], ['connection', 1], ['appearance', 2], ['data', 3]]) {
    assert.match(settings, new RegExp(`settings-group" :style="\\{ '--stagger-i': ${idx} \\}" aria-labelledby="settings-group-${group}"`),
      `settings-group-${group} must carry --stagger-i: ${idx}`);
  }

  // 2026-12-26: the API page's staggered surface is the provider list inside
  // the pane component (the chips became list rows over the added providers).
  const api = await read('src/components/api/ApiProviderPane.vue');
  assert.match(api, /class="apiw-card mp-list" :class="\{ 'stagger-batch': staggerOpen \}"/);
  assert.match(api, /v-for="\(\w+, i\) in pane\.rows"/);
  assert.match(api, /:style="\{ '--stagger-i': i \}"/);

  // The extensions hub shares the workshop card recipe, so both hubs stagger.
  const ext = await read('src/components/views/ExtensionsHubPanel.vue');
  assert.match(ext, /<div class="tab-hub-cards" :class="\{ 'stagger-batch': staggerOpen \}" @animationend="endStaggerOnLast\(\$event\)" @animationstart\.capture="endStaggerOnStart">/);
  assert.match(ext, /v-for="\(\w+, i\) in entries" :key="entry\.view" class="tab-hub-row-card" :style="\{ '--stagger-i': i \}"/);
});

test('chat messages do not participate in the stagger', async () => {
  const list = await read('src/components/chat/MessageList.vue');
  assert.ok(!/stagger-batch/.test(list), 'MessageList must not stagger (40-floor mount red line)');
});

test('every staggered surface hands the fallback handler to its template', async () => {
  // 2026-12-19: endStaggerOnStart was defined in all five surfaces but returned
  // from none (since 2026-12-01), so the template handler was unbound, Vue
  // warned on every render and the 700 ms fallback never ran.
  const surfaces = [
    'src/components/chat/ConversationList.vue',
    'src/components/views/SettingsPanel.vue',
    'src/components/api/ApiProviderPane.vue',
    'src/components/views/ExtensionsHubPanel.vue',
    'src/components/views/WorkshopHubPanel.vue'
  ];
  for (const file of surfaces) {
    const src = (await read(file)).replace(/\.\.\.\(ctx \|\| \{\}\)/g, '...ctx');
    assert.match(src, /const endStaggerOnStart = \(\) => \{/, `${file} defines the fallback`);
    assert.match(src, /@animationstart\.capture="endStaggerOnStart"/, `${file} binds it in the template`);
    assert.match(src, /return \{[^}]*\bendStaggerOnStart\b/, `${file} must return endStaggerOnStart from setup`);
  }
});
