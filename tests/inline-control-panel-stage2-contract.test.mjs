import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import { filterBlockedStyleText, findUiTemplateUpdateBlock, isStandaloneRenderedContent, normalizeStyleFilterHit } from '../src/modules/style-filter.mjs';
import { formatLatestTokenCount } from '../src/modules/utils.mjs';

test('style filter strips blocked clichés and reports hits', () => {
  const hits = [];
  const out = filterBlockedStyleText('他极其冷静。他的眼中带着一种深沉的疲惫。他点了点头。', { collect: hits });
  assert.equal(out.includes('极其'), false);
  assert.equal(out.includes('带着一种'), false);
  assert.equal(out.includes('他点了点头'), true);
  assert.ok(hits.some(h => h.includes('极其')));
  assert.ok(hits.some(h => h.includes('带着一种')));
});

test('style filter never touches quoted dialogue', () => {
  const out = filterBlockedStyleText('“她极其冷静，不容置疑地说。”他退了出去。', {});
  assert.equal(out.includes('她极其冷静，不容置疑地说。'), true);
});

test('style filter passes through standalone rendered content and disabled state', () => {
  const html = '<div class="ui">\n<p>极其</p>\n</div>';
  assert.equal(filterBlockedStyleText(html, {}), html);
  const fenced = '```\n极其\n```';
  assert.equal(filterBlockedStyleText(fenced, {}), fenced);
  const plain = '极其冷静，不容置疑。';
  assert.equal(filterBlockedStyleText(plain, { enabled: false }), plain);
  assert.equal(isStandaloneRenderedContent('<!doctype html><html></html>'), true);
  assert.equal(isStandaloneRenderedContent('普通正文极其'), false);
});

test('ui-template update block tail is excluded from filtering', () => {
  const text = '他极其冷静。\n<ui_template_updates>[{"a":1}]</ui_template_updates>';
  const block = findUiTemplateUpdateBlock(text);
  assert.ok(block, 'update block should be found');
  assert.equal(block.index, text.indexOf('<ui_template_updates'));
  const out = filterBlockedStyleText(text, {});
  assert.equal(out.includes('<ui_template_updates>[{"a":1}]</ui_template_updates>'), true);
});

test('normalizeStyleFilterHit trims punctuation and bold markers', () => {
  assert.equal(normalizeStyleFilterHit('，**极其**'), '极其');
  assert.equal(normalizeStyleFilterHit('极其**；'), '极其**；');
  assert.equal(normalizeStyleFilterHit('  '), '');
});

test('formatLatestTokenCount renders compact k values', () => {
  assert.equal(formatLatestTokenCount(7180), '7.18k');
  assert.equal(formatLatestTokenCount(2450), '2.45k');
  assert.equal(formatLatestTokenCount(999), '999');
  assert.equal(formatLatestTokenCount(0), '0');
  assert.equal(formatLatestTokenCount(null), '0');
});

test('stage-2 settings defaults exist with upstream-parity values', async () => {
  const source = await readFile(new URL('../src/composables/useSettingsState.mjs', import.meta.url), 'utf8');
  assert.match(source, /reasoningEffort: '',\s*\/\/ inline panel/);
  assert.match(source, /styleFilterEnabled: true,\s*\/\/ inline panel/);
  assert.match(source, /showLatestUsageBar: false,\s*\/\/ inline panel/);
});

test('chat payload carries reasoning_effort only when set', async () => {
  const source = await readFile(new URL('../src/composables/useMessageSender.mjs', import.meta.url), 'utf8');
  assert.match(source, /\.\.\.\(settings\.reasoningEffort \? \{ reasoning_effort: settings\.reasoningEffort \} : \{\}\)/);
  // Style filter runs on the finalized assistant body in the success path
  assert.match(source, /import \{ filterBlockedStyleText \} from '\.\.\/modules\/style-filter\.mjs';/);
  assert.match(source, /if \(assistantMessage && settings\.styleFilterEnabled\) \{\s*const styleFilterHits = \[\];\s*assistantMessage\.content = filterBlockedStyleText\(/);
});

test('app.mjs defines the reasoning slider; useTokenUsage defines the latest-main-usage computed', async () => {
  const source = await readFile(new URL('../src/modules/app.mjs', import.meta.url), 'utf8');
  assert.match(source, /const reasoningEffortOptions = \[[\s\S]*?value: 'none', label: '关闭'[\s\S]*?value: 'max', label: '最高（max）'[\s\S]*?value: '', label: '默认' \}\n {8}\];/);
  assert.match(source, /const reasoningEffortSlider = computed\(\{\s*get: \(\) => Math\.max\(0, reasoningEffortOptions\.findIndex\(option => option\.value === settings\.reasoningEffort\)\),\s*set: index => \{ settings\.reasoningEffort = reasoningEffortOptions\[index\]\?\.value \|\| ''; \}\s*\}\);/);
  assert.match(source, /const reasoningEffortLabel = computed\(\(\) => reasoningEffortOptions\[reasoningEffortSlider\.value\]\.label\);/);
  // (arch slimming C3: the computed lives in useTokenUsage.mjs)
  const usage = await readFile(new URL('../src/composables/useTokenUsage.mjs', import.meta.url), 'utf8');
  assert.match(usage, /const latestMainTokenUsage = computed\(\(\) => \(\s*tokenUsageHistory\.value\.find\(entry => entry\.type === 'chat'\) \|\| null\s*\)\);/);
  // Runtime-only: style filter hits never persist to chat storage. The set
  // lives in chat-serialize.mjs (arch slimming B2); the behavior itself is
  // locked in tests/chat-serialize.test.mjs.
  const serializeModule = await readFile(new URL('../src/modules/chat-serialize.mjs', import.meta.url), 'utf8');
  assert.match(serializeModule, /'styleFilterHits'/);
  // Exposed to appContext for MessageInput passthrough
  assert.match(source, /reasoningEffortSlider, reasoningEffortLabel, latestMainTokenUsage, showNoMemoryNeededModal/);
  assert.match(source, /formatLatestTokenCount, formatTokenAggregate/);
});

test('the stage-2 controls live in the composer menu and the top-bar panel; the usage info bar stays in MessageInput', async () => {
  const messageInput = await readFile(new URL('../src/components/chat/MessageInput.vue', import.meta.url), 'utf8');
  // 2026-12-26 (model pool): 思考强度 (was 推理强度) rides the 「选择模型」 menu;
  // the toggles moved to 对话设置 in the chat top bar.
  const picker = await readFile(new URL('../src/components/chat/ModelPickerPopover.vue', import.meta.url), 'utf8');
  assert.match(picker, /<span>思考强度<\/span>/);
  assert.match(picker, /v-model\.number="picker\.effort" type="range" min="0" max="5" step="1" aria-label="思考强度"/);
  assert.match(picker, /\{\{ picker\.effortLabel \}\}/);
  const params = await readFile(new URL('../src/components/chat/ChatParamsButton.vue', import.meta.url), 'utf8');
  // 2026-12-28: 最新用量 renamed 用量信息 (the bar now shows speed / session
  // tokens / cache hit rate / context capacity); the settings key stays.
  assert.match(params, /<span>用量信息<\/span>/);
  assert.match(params, /v-model="params\.settings\.showLatestUsageBar"[\s\S]*?aria-label="用量信息"/);
  assert.match(params, /v-model="params\.settings\.styleFilterEnabled"[\s\S]*?aria-label="文风过滤"/);
  // 用量信息 bar floats directly above the input island (2026-12-28): it is a
  // sibling of the input column (not inside it) and absolutely positioned
  // above the bar, so toggling it never changes the composer's height. It
  // renders as soon as the toggle is on (em dashes until a request lands) and
  // reads the four figures from buildUsageInfo: speed, session tokens, cache
  // hit rate, context ring.
  assert.match(messageInput, /v-if="settings\.showLatestUsageBar"/);
  assert.match(messageInput, /class="usage-info-bar"/);
  const usageBarAt = messageInput.indexOf('class="usage-info-bar"');
  const inputColumnAt = messageInput.indexOf('class="relative w-full max-w-lg pointer-events-auto flex flex-col input-column"');
  assert.ok(usageBarAt > 0 && inputColumnAt > usageBarAt, 'the usage info bar sits outside the input column');
  const styles = await readFile(new URL('../assets/css/styles.css', import.meta.url), 'utf8');
  assert.match(styles, /\.usage-info-bar \{[\s\S]{0,300}position: absolute;\s*\n\s*bottom: calc\(100% \+ 1px\);/, 'the bar floats above the island');
  assert.match(styles, /\.usage-info-bar \{[\s\S]{0,500}background: transparent;/, 'the bar has no background plate');
  assert.match(messageInput, /usage-info-speed/);
  assert.match(messageInput, /usage-info-pill/);
  assert.match(messageInput, /usage-info-context/);
  assert.match(messageInput, /usage-info-ring-fill/);
  assert.match(messageInput, /formatTokensPerSecond/);
  assert.match(messageInput, /formatUsagePercent/);
  assert.match(messageInput, /buildUsageInfo\(\s*toValue\(ctx\?\.tokenUsageHistory\),\s*scopeId,\s*toValue\(ctx\?\.effectiveContextCapacity\),/);
  // Capacity era (plan v2 §5): the ring numerator adds the output reservation
  // and the 80% soft trigger line renders as a tick on the ring.
  assert.match(messageInput, /toValue\(ctx\?\.effectiveContextCapacity\),\s*\n\s*Number\(ctx\?\.settings\?\.maxOutputTokens\)/);
  assert.match(messageInput, /usage-info-ring-mark/);
});

test('immersive-mode toggle re-reveals bubbles whose reveal class was wiped', async () => {
  const source = await readFile(new URL('../src/modules/app.mjs', import.meta.url), 'utf8');
  // The immersive flip routes through the generalized revealVisibleBubbles
  // helper: viewport rows are revealed directly (device bug1: rows rendered
  // while the chat view was hidden kept opacity 0 after the view returned,
  // because the IntersectionObserver callback never fired for them) and the
  // rest get a fresh observe so the IO can re-fire.
  assert.match(source, /watch\(\(\) => settings\.immersiveMode, revealVisibleBubbles\);/);
  assert.match(source, /const revealVisibleBubbles = async \(\) => \{[\s\S]*?el\.classList\.add\('reveal-active'\);[\s\S]*?scrollRevealObserver\.unobserve\(el\);/);
  assert.match(source, /watch\(currentView, \(view\) => \{[\s\S]*?if \(view === 'chat'\) revealVisibleBubbles\(\);/);
});

test('request diagnostics snapshot records the reasoning effort param', async () => {
  const source = await readFile(new URL('../src/composables/useMessageSender.mjs', import.meta.url), 'utf8');
  assert.match(source, /temperature: settings\.temperature,\s*reasoning_effort: settings\.reasoningEffort \|\| undefined,/);
});

test('journal summary carries the reasoning effort tag for diagnostics exports', async () => {
  const source = await readFile(new URL('../src/composables/useMessageSender.mjs', import.meta.url), 'utf8');
  assert.match(source, /'chat generate'\)\s*\n\s*\+ \(settings\.reasoningEffort \? ` · effort=\$\{settings\.reasoningEffort\}` : ''\)/);
});

test('journal records server-reported reasoning tokens for effort verification', async () => {
  const [diag, sender] = await Promise.all([
    readFile(new URL('../src/modules/request-diagnostics.mjs', import.meta.url), 'utf8'),
    readFile(new URL('../src/composables/useMessageSender.mjs', import.meta.url), 'utf8')
  ]);
  // usage() channel stores token numbers only (null-safe, no plaintext)
  assert.match(diag, /usage\(usage\) \{[\s\S]*?'inputTokens', 'outputTokens', 'totalTokens', 'reasoningTokens', 'cacheReadTokens'[\s\S]*?record\.outputs\.usage = entry;/);
  assert.match(diag, /usage\(\) \{ \/\* no-op \*\/ \}/);
  // sender feeds the normalized API usage into the journal before completing
  assert.match(sender, /requestDiagnostic\?\.usage\?\.\(normalizeApiUsage\(responseUsage\)\);\s*requestDiagnostic\?\.complete\(/);
});
