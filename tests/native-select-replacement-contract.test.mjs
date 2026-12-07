// Native-select replacement contract (2026-12-06, device feedback).
//
// Android WebViews open native `<select>` pickers in a system-styled dialog
// that clashes with the app's look, and a select inside a card iframe used to
// strand the chat input dock hidden (the frame shim reported SELECT focus as
// "editable" and the picker's dismissal never delivered the matching blur).
// The app's own settings must not ship raw selects: everything goes through
// the CustomSelect component, and the frame shim must no longer treat SELECT
// as an editable target.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const read = (path) => readFile(new URL('../' + path, import.meta.url), 'utf8');

test('the frame shim no longer reports SELECT focus as editable', async () => {
  const utils = await read('src/modules/utils.mjs');
  // Only the injected shim body is contract material (comments in the same
  // file legitimately mention SELECT).
  const shim = utils.slice(utils.indexOf('const scriptShim = `'), utils.indexOf('let content = rawHtml'));
  assert.ok(shim, 'scriptShim block should be locatable');
  assert.match(shim, /function isEditable\(el\) \{/);
  assert.match(shim, /if \(tag === 'INPUT' \|\| tag === 'TEXTAREA'\) return true;/,
    'INPUT/TEXTAREA still count as editable (keyboard must cover them)');
  assert.ok(!shim.includes("'SELECT'"),
    "SELECT must not be reported as editable — its native picker dismissal never delivers a matching focusout, stranding the chat input dock hidden (2026-12-06 device finding)");
  assert.match(shim, /return el\.isContentEditable === true;/,
    'contentEditable hosts keep reporting focus');
});

test('settings panels and the character editor carry no raw native selects', async () => {
  const sources = {
    TtsSettings: await read('src/components/settings/TtsSettings.vue'),
    MemoryPanel: await read('src/components/views/MemoryPanel.vue'),
    CharacterEditorModal: await read('src/components/worldinfo/CharacterEditorModal.vue')
  };
  for (const [name, source] of Object.entries(sources)) {
    // Strip comments before scanning: the fix rationale mentions <select>.
    const markup = source.replace(/^[\s\S]*?<\/template>/, (m) => m) // keep template
      .split('<script>')[0];
    assert.ok(!/<select\b/.test(markup), `${name} must not render a native <select> element`);
    assert.match(source, /<custom-select/, `${name} must render the styled CustomSelect`);
    assert.match(source, /RPHubCustomSelect as CustomSelect/, `${name} must import CustomSelect locally`);
  }
});

test('the replaced selects keep their bindings and option semantics', async () => {
  const tts = await read('src/components/settings/TtsSettings.vue');
  const memory = await read('src/components/views/MemoryPanel.vue');
  const editor = await read('src/components/worldinfo/CharacterEditorModal.vue');
  // TTS: provider switch still fires the prefill handler, read-mode keeps its
  // two semantic values.
  assert.match(tts, /v-model="settings\.ttsCloudProviderId" :options="ttsCloudProviderSelectOptions"/);
  assert.match(tts, /@change="onTtsCloudProviderChange"/);
  assert.match(tts, /v-model="settings\.ttsCloudModel"\s*\n\s*:options="ttsCloudModelOptions"/);
  assert.match(tts, /v-model="settings\.ttsCloudVoice"\s*\n\s*:options="ttsCloudVoiceOptions"/);
  assert.match(tts, /v-model="ttsReadMode" :options="ttsReadModeOptions"/);
  assert.match(tts, /value: 'full', label: '全文朗读'/);
  assert.match(tts, /value: 'dialogue', label: '只读台词（引号内容）'/);
  // Memory: provider options reshaped to {value,label}, fact status keeps its
  // two values.
  assert.match(memory, /v-model="memorySettings\.memoryProviderId" :options="memoryProviderSelectOptions"/);
  assert.match(memory, /\.map\(p => \(\{ value: p\.id, label: p\.name \}\)\)/);
  assert.match(memory, /v-model="factDraft\.status" :options="factStatusOptions"/);
  assert.match(memory, /value: 'open', label: '进行中'/);
  assert.match(memory, /value: 'closed', label: '已关闭'/);
  // Character editor: the empty value stays a real option ("跟随全局设置").
  assert.match(editor, /v-model="editingCharacter\.data\.ttsVoice" :options="characterVoiceSelectOptions"/);
  assert.match(editor, /value: '', label: '跟随全局设置'/);
});
