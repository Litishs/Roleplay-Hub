import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

test('MessageInput keeps one 「选择模型」 entry and hands the picker a narrowed context', async () => {
  const messageInput = await readFile(new URL('../src/components/chat/MessageInput.vue', import.meta.url), 'utf8');
  const picker = await readFile(new URL('../src/components/chat/ModelPickerPopover.vue', import.meta.url), 'utf8');
  const styles = await readFile(new URL('../assets/css/styles.css', import.meta.url), 'utf8');

  // 2026-12-26 (model pool): the quick-settings panel is gone. One trigger in
  // the flat action strip under the input row opens the pool-backed menu.
  assert.match(messageInput, /@click\.stop="showChatModelSelector = !showChatModelSelector"/);
  assert.match(messageInput, /title="选择模型" aria-label="选择模型"/);
  assert.ok(
    messageInput.indexOf('title="选择模型"') > messageInput.indexOf('ref="inputBox"'),
    'the trigger sits in the action strip below the input textarea',
  );
  const sendRow = messageInput.match(/<div class="relative w-full flex items-end gap-2">[\s\S]*?<\/div>\r?\n/)?.[0] || '';
  assert.ok(sendRow.includes('sendMessage') && !sendRow.includes('showChatModelSelector'),
    'input/send row must not contain the trigger');
  // No model-name chip next to the trigger (the maintainer's call: no room).
  const triggerBlock = messageInput.match(/<div class="relative flex items-center">[\s\S]*?<\/div>/)?.[0] || '';
  assert.doesNotMatch(triggerBlock, /settings\.model\b/, 'the strip shows no model name');
  assert.match(messageInput, /<model-picker-popover><\/model-picker-popover>/, 'the popover is a child component');

  // The popover reads a narrowed provided context assembled from members the
  // composer already receives; the popover itself never injects appContext.
  assert.match(messageInput, /import \{ useModelPicker \} from "\.\.\/\.\.\/composables\/useModelPicker\.mjs";/);
  assert.match(messageInput, /provide\("modelPicker", reactive\(useModelPicker\(\{/);
  assert.match(messageInput, /selectChatModel: ctx\?\.selectChatModel,/);
  assert.match(messageInput, /reasoningEffortSlider: ctx\?\.reasoningEffortSlider,/);
  assert.match(picker, /const picker = inject\("modelPicker"\);/);
  assert.doesNotMatch(picker, /inject\("appContext"/, 'the popover never injects the whole appContext');

  // Retired with the slots: the slot rows, the mode switch, the panel class.
  assert.doesNotMatch(messageInput, /quick-settings-panel|title="快速设置"|chatModelSlots|selectChatModelSlot|modelMode/);
  assert.doesNotMatch(messageInput, /v-model\.number="settings\.temperature"|v-model="settings\.stream"/,
    'temperature and the toggles moved to 对话设置 in the chat top bar');

  // Popover anchored above-right of the trigger, clearing the input row; it
  // cannot carry a blur (it is nested in the composited composer dock, and a
  // second blur there rendered the action bar through it, 2026-11-26), so it
  // uses the dedicated opaque surface.
  assert.match(picker, /class="absolute bottom-full right-0 mb-14 z-50 pointer-events-auto transform-gpu origin-bottom-right mp-pop-anchor"/);
  assert.match(picker, /class="mp-pop quick-popover-surface /);
  assert.doesNotMatch(picker, /backdrop-blur|rph-acrylic-panel/);
  // Sizing is a real class (Tailwind did not emit the old arbitrary value).
  assert.match(messageInput, /<textarea rows="1" role="textbox"/);
  assert.match(styles, /\.mp-pop \{[\s\S]{0,220}width: min\(22rem, calc\(100vw - 3rem\)\);/);
  assert.match(styles, /\.mp-pop \{[\s\S]{0,320}max-height: min\(26rem, calc\(100dvh - 9rem\)\);/);
});

test('the 「选择模型」 menu is three tiers with no recent row', async () => {
  const picker = await readFile(new URL('../src/components/chat/ModelPickerPopover.vue', import.meta.url), 'utf8');
  // Tier 1: the provider row (name + 内置/自定义 badge + ›) swaps in the
  // provider list; tier 2: the model list with a search box; tier 3: 思考强度.
  assert.match(picker, /class="mp-pop-prov" aria-label="切换供应商" @click="picker\.showProviders\(\)"/);
  assert.match(picker, /\{\{ picker\.activeProvider\.builtin \? '内置' : '自定义' \}\}/);
  assert.match(picker, /class="mp-pop-back" aria-label="返回模型列表"/);
  assert.match(picker, />全部模型</, 'the provider list offers every provider');
  assert.match(picker, /管理模型/, 'the provider list links to the settings page');
  assert.doesNotMatch(picker, /最近使用/, 'no recently-used row (the maintainer\'s call)');
  assert.match(picker, /v-model="picker\.query"[^>]*aria-label="搜索模型"/);
  assert.match(picker, /@click="picker\.pick\(group\.providerId, model\.id\)"/);
  assert.match(picker, /<span>思考强度<\/span>/);
  assert.match(picker, /v-model\.number="picker\.effort" type="range" min="0" max="5" step="1" aria-label="思考强度"/);
});

test('app.mjs exposes selectChatModel for the composer picker (the slot pair is retired)', async () => {
  const source = await readFile(new URL('../src/modules/app.mjs', import.meta.url), 'utf8');
  // The provider glue moved here in arch slimming C5.
  const providerConfig = await readFile(new URL('../src/composables/useProviderConfig.mjs', import.meta.url), 'utf8');
  // The model selection glue moved here in arch slimming C6.
  const modelSelection = await readFile(new URL('../src/composables/useModelSelection.mjs', import.meta.url), 'utf8');

  // 2026-12-26: the three slots became the model pool. The composer picker
  // binds the chat model and its provider in one call; nothing switches a
  // mode any more.
  assert.match(modelSelection, /const selectChatModel = \(providerId, modelId\) => \{/);
  assert.match(modelSelection, /if \(!model \|\| !isValidChatProviderId\(provider\)\) return false;\s*settings\.model = model;\s*settings\.chatProviderId = provider;/);
  assert.doesNotMatch(modelSelection, /chatModelSlots|selectChatModelSlot|modelMode/);

  // Bindings are only written for known provider ids
  assert.match(providerConfig, /const isValidChatProviderId = \(providerId\) => \{/);

  // Exposed to appContext so the composer picker can use it
  assert.match(source, /fetchModels, selectModel, selectChatModel, sendMessage/);
});

test('the model pool and the vision provider binding persist in settings state', async () => {
  const settingsState = await readFile(new URL('../src/composables/useSettingsState.mjs', import.meta.url), 'utf8');
  assert.match(settingsState, /modelPool: \{\},\s*\n\s*modelPoolVersion: 0/,
      'the pool rides the settings reactive and migrates once');
  assert.match(settingsState, /visionModelProvider: '',/,
      "the vision provider binding defaults to '' (legacy: rides the chat provider)");
  assert.doesNotMatch(settingsState, /qualityModelProvider|fastModelProvider/);
});
