import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const [_html, _settingsHtml, app, apiProviderDetail, apiConfigState, providerConfig, modelSelection] = await Promise.all([
    readFile(new URL('../index.html', import.meta.url), 'utf8'),
    readFile(new URL('../src/components/views/SettingsPanel.vue', import.meta.url), 'utf8'),
    readFile(new URL('../src/modules/app.mjs', import.meta.url), 'utf8'),
    // 2026-12-26: the key editor lives in the provider detail component and
    // reaches the glue through the provider pane (pane.* on the template).
    readFile(new URL('../src/components/api/ApiProviderDetail.vue', import.meta.url), 'utf8'),
    readFile(new URL('../src/composables/useApiConfig.mjs', import.meta.url), 'utf8'),
    // The paste/key glue moved here in arch slimming C5.
    readFile(new URL('../src/composables/useProviderConfig.mjs', import.meta.url), 'utf8'),
    // The model fetch glue moved here in arch slimming C6.
    readFile(new URL('../src/composables/useModelSelection.mjs', import.meta.url), 'utf8'),
]);

test('API Key input explicitly synchronizes WebView password and paste events', () => {
    assert.match(apiProviderDetail, /ref="apiKeyInput"\s+v-model="pane\.settings\.apiKey"/);
    assert.match(apiProviderDetail, /@input="pane\.syncApiKeyInput"\s+@change="pane\.syncApiKeyInput"/);
    assert.match(apiProviderDetail, /@compositionend="pane\.syncApiKeyInput"\s+@blur="pane\.syncApiKeyInput"/);
});

test('API actions read the live input before validation or iframe sync', () => {
    assert.match(modelSelection, /const fetchModels = async \(isManual = false\) => \{\s+const apiKey = syncApiKeyInput\(\)/);
    assert.match(providerConfig, /const checkApiStatus = async \(\) => \{\s+syncApiKeyInput\(\)/);
    assert.match(app, /const syncSettingsToGenerator = \(\) => \{\s+syncApiKeyInput\(\)/);
});

test('API Key input supports show/hide visibility toggle and paste from clipboard', () => {
    assert.match(apiProviderDetail, /:type="pane\.apiKeyVisible \? 'text' : 'password'"/);
    assert.match(apiProviderDetail, /@click="pane\.toggleApiKeyVisibility"/);
    assert.match(apiProviderDetail, /@click="pane\.pasteApiKeyFromClipboard"/);
    assert.match(apiProviderDetail, /autocomplete="off"\s+autocapitalize="none"\s+autocorrect="off"\s+spellcheck="false"/);
});

test('pasteApiKeyFromClipboard prefers the native clipboard plugin and writes settings.apiKey', () => {
    // apiKeyVisible lives in useApiConfig (Phase 2)
    assert.match(apiConfigState, /const apiKeyVisible = ref\(false\);/);
    assert.match(providerConfig, /const pasteApiKeyFromClipboard = async \(\) => \{/);
    assert.match(providerConfig, /window\.Capacitor\?\.Plugins\?\.NativeStorage/);
    assert.match(providerConfig, /typeof native\.clipboardRead === 'function'/);
    assert.match(providerConfig, /settings\.apiKey = text;/);
});

test('Android NativeStoragePlugin exposes clipboardRead', async () => {
    const java = await readFile(new URL('../android/app/src/main/java/com/roleplayhub/app/NativeStoragePlugin.java', import.meta.url), 'utf8');
    assert.match(java, /@PluginMethod\s+public void clipboardRead\(PluginCall call\)/);
    assert.match(java, /ClipboardManager clipboard = \(ClipboardManager\) getContext\(\)\.getSystemService\(Context\.CLIPBOARD_SERVICE\);/);
});
