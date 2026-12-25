import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

test('MessageInput hosts the inline quick-settings panel bound to existing settings', async () => {
  const messageInput = await readFile(new URL('../src/components/chat/MessageInput.vue', import.meta.url), 'utf8');

  // Trigger button in the flat action strip under the input row
  assert.match(messageInput, /@click\.stop="showChatModelSelector = !showChatModelSelector"/);
  assert.match(messageInput, /title="快速设置"/);
  // QQ-style dock (2026-11-24): the trigger lives in the action strip BELOW the
  // input textarea, as the last button of the evenly-spread row
  assert.ok(
    messageInput.indexOf('title="快速设置"') > messageInput.indexOf('ref="inputBox"'),
    'quick-settings trigger should sit in the action strip below the input textarea',
  );
  const sendRow = messageInput.match(/<div class="relative w-full flex items-end gap-2">[\s\S]*?<\/div>\r?\n/)?.[0] || '';
  assert.ok(sendRow.includes('sendMessage') && !sendRow.includes('showChatModelSelector'),
    'input/send row should not contain the quick-settings trigger');

  // Popover panel anchored above-right of the trigger, clearing the input row
  assert.match(messageInput, /v-if="showChatModelSelector"/);
  assert.match(messageInput, /absolute bottom-full right-0 mb-14 z-50 pointer-events-auto quick-settings-panel/);
  // The panel cannot carry a blur: it is nested inside the input dock, which is
  // already a composited backdrop-filter layer, and a second blur there rendered
  // the message action bar through the panel (2026-11-26). It uses a dedicated
  // opaque surface instead.
  assert.match(messageInput, /@click\.stop\s+class="quick-popover-surface /);
  assert.doesNotMatch(messageInput, /bg-white\/95 backdrop-blur-xl/);
  assert.doesNotMatch(messageInput, /quick-settings-panel[\s\S]{0,200}rph-acrylic-panel/);
  // Sizing (2026-11-24): one-row textarea = 44px, same as the send key; the
  // popover width is a real class because Tailwind did not emit the old
  // w-[min(22rem,calc(100vw_-_3rem))] arbitrary value.
  assert.match(messageInput, /<textarea rows="1" role="textbox"/);
  const styles = await readFile(new URL('../assets/css/styles.css', import.meta.url), 'utf8');
  assert.match(styles, /\.quick-settings-panel \{[\s\S]{0,220}width: min\(22rem, calc\(100vw - 3rem\)\);/);
  assert.match(styles, /\.quick-settings-panel \{[\s\S]{0,320}max-height: calc\(100dvh - 6rem\);/);

  // Model slots wired to the app-level computed/select pair; each row shows
  // the slot's bound provider label when one is recorded
  assert.match(messageInput, /v-for="\(slot, slotIndex\) in chatModelSlots"/);
  assert.match(messageInput, /@click="selectChatModelSlot\(slot\)"/);
  assert.match(messageInput, /:disabled="!slot\.model"/);
  assert.match(messageInput, /modelMode === slot\.mode && slot\.model/);
  assert.match(messageInput, /slot\.providerLabel/, 'slot rows surface the bound provider display name');

  // Temperature slider and toggles bind to existing settings fields
  assert.match(messageInput, /v-model\.number="settings\.temperature" type="range" min="0"\s*\n\s*max="1" step="0\.01"/);
  assert.match(messageInput, /v-model="settings\.stream"[\s\S]*?settings-toggle--compact settings-toggle--solid/);
  assert.match(messageInput, /v-model="settings\.immersiveMode"[\s\S]*?settings-toggle--compact settings-toggle--solid/);
});

test('app.mjs defines and exposes chatModelSlots and selectChatModelSlot', async () => {
  const source = await readFile(new URL('../src/modules/app.mjs', import.meta.url), 'utf8');
  // The provider glue moved here in arch slimming C5.
  const providerConfig = await readFile(new URL('../src/composables/useProviderConfig.mjs', import.meta.url), 'utf8');
  // The model selection glue moved here in arch slimming C6.
  const modelSelection = await readFile(new URL('../src/composables/useModelSelection.mjs', import.meta.url), 'utf8');

  // Slots derived from the three configured slot models, each carrying its
  // bound chat provider (2026-09-06: slots swap provider+model together)
  assert.match(modelSelection, /const chatModelSlots = computed\(\(\) => \[[\s\S]*?mode: 'quality', model: settings\.qualityModel \|\| '', providerId: settings\.qualityModelProvider \|\| ''[\s\S]*?mode: 'balanced', model: settings\.balancedModel \|\| '', providerId: settings\.balancedModelProvider \|\| ''[\s\S]*?mode: 'fast', model: settings\.fastModel \|\| '', providerId: settings\.fastModelProvider \|\| ''[\s\S]*?\]\);/);

  // Selection delegates to modelMode, whose setter syncs settings.model, and
  // rebinds chatProviderId when the slot carries a valid provider binding
  assert.match(modelSelection, /const selectChatModelSlot = \(slot\) => \{\s*if \(!slot \|\| !slot\.model\) return;\s*modelMode\.value = slot\.mode;\s*if \(isValidChatProviderId\(slot\.providerId\)\) \{\s*settings\.chatProviderId = slot\.providerId;\s*\}\s*\};/);

  // Slot provider bindings are only written for known provider ids
  assert.match(providerConfig, /const isValidChatProviderId = \(providerId\) => \{/);

  // Exposed to appContext so MessageInput.vue (full ctx passthrough) can use them
  assert.match(source, /modelMode, chatModelSlots, selectChatModelSlot, reasoningEffortSlider, reasoningEffortLabel, latestMainTokenUsage, showNoMemoryNeededModal/);
});

test('slot provider bindings persist in settings state', async () => {
  const settingsState = await readFile(new URL('../src/composables/useSettingsState.mjs', import.meta.url), 'utf8');
  assert.match(settingsState, /qualityModelProvider: '',[^\n]*\n\s*balancedModelProvider: '',\s*fastModelProvider: ''/,
      "the three slot provider fields default to '' (legacy slots = model-only)");
});
