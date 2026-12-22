// Contract tests for the API settings page upstream sync (2026-09):
// Task A - merged slot selector: ApiConfig.vue opens the model picker in
//   'quickModels' mode; ModalDialog.vue shows a 3-slot tab bar and commits
//   through app.mjs selectQuickModels.
// Task B - image-gen status: checkImageGenStatus probes IMAGE_GEN_BASE_URL
//   and fetchQuota restores the real /api/api/getUser request.
// See documents/API连接与服务页-上游同步工程方案.md
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const [apiConfigHtml, modalDialogHtml, app, settingsStateSource, apiConfigSource, uiSelectSource, balanceComposable, modelSelection] = await Promise.all([
    readFile(new URL('../src/components/views/ApiConfigPage.vue', import.meta.url), 'utf8'),
    readFile(new URL('../src/components/common/ModalDialog.vue', import.meta.url), 'utf8'),
    readFile(new URL('../src/modules/app.mjs', import.meta.url), 'utf8'),
    readFile(new URL('../src/composables/useSettingsState.mjs', import.meta.url), 'utf8'),
    readFile(new URL('../src/composables/useApiConfig.mjs', import.meta.url), 'utf8'),
    readFile(new URL('../src/modules/ui-select.mjs', import.meta.url), 'utf8'),
    // The balance glue moved here in arch slimming C4.
    readFile(new URL('../src/composables/useProviderBalance.mjs', import.meta.url), 'utf8'),
    // The model selection glue moved here in arch slimming C6.
    readFile(new URL('../src/composables/useModelSelection.mjs', import.meta.url), 'utf8'),
]);

// --- Task A: merged slot selector ---

test('ApiConfig.vue collapses the three preset slots into one quickModels selector', () => {
    assert.match(apiConfigHtml, /@click="openModelSelector\('quickModels'\)"/,
        'the merged dropdown must open the picker in quickModels mode');
    assert.match(apiConfigHtml,
        /已配置 \{\{ \[settings\.qualityModel, settings\.balancedModel, settings\.fastModel\]\.filter\(Boolean\)\.length \}\} \/ 3 个槽位/,
        'the dropdown must show the configured / 3 slots summary');
    // The three independent slot inputs are gone.
    assert.ok(!apiConfigHtml.includes("openModelSelector('qualityModel')"), 'qualityModel slot input removed');
    assert.ok(!apiConfigHtml.includes("openModelSelector('balancedModel')"), 'balancedModel slot input removed');
    assert.ok(!apiConfigHtml.includes("openModelSelector('fastModel')"), 'fastModel slot input removed');
});

test('ModalDialog.vue supports the slot-batch mode next to single-model mode', () => {
    assert.match(modalDialogHtml, /const isSlotMode = computed\(\(\) => ctx\.modelSelectionTarget && ctx\.modelSelectionTarget\.value === 'quickModels'\)/,
        'slot mode is derived solely from modelSelectionTarget === quickModels');
    assert.match(modalDialogHtml, /const draftSlotModels = ref\(\['', '', ''\]\)/,
        'slot drafts preload as three empty strings');
    assert.match(modalDialogHtml, /const chooseSlotModel = \(modelId, providerId = ''\) => \{/,
        'slot drafts record which provider each model came from');
    assert.match(modalDialogHtml, /draftSlotModels\.value\[idx\] = sameModel \? '' : modelId;/,
        'clicking the same model again clears the slot');
    assert.match(modalDialogHtml, /ctx\.selectQuickModels\?\.\(\[\.\.\.draftSlotModels\.value\], \[\.\.\.draftSlotProviders\.value\]\)/,
        'closing the picker commits drafts (models + providers) via appContext selectQuickModels');
    assert.match(modalDialogHtml, /@click="isSlotMode \? chooseSlotModel\(model\.id, model\._providerId\) : selectModel\(model\.id, model\._providerId\)"/,
        'both modes pass the model\'s source provider');
});

test('app.mjs exposes selectQuickModels and commits all three slots', () => {
    assert.match(modelSelection, /const selectQuickModels = \(slotModels, slotProviders = \[\]\) => \{/);
    assert.match(modelSelection, /settings\.qualityModel = slotModels\[0\] \|\| '';/);
    assert.match(modelSelection, /settings\.balancedModel = slotModels\[1\] \|\| '';/);
    assert.match(modelSelection, /settings\.fastModel = slotModels\[2\] \|\| '';/);
    assert.match(modelSelection, /const slotProviderKeys = \['qualityModelProvider', 'balancedModelProvider', 'fastModelProvider'\];/,
        'batch commits also persist each slot\'s provider binding');
    assert.match(modelSelection, /modelMode\.value = modeMap\[nonEmptyIdx\];/,
        'the active chat mode follows the first non-empty slot');
    assert.match(modelSelection, /if \(isValidChatProviderId\(boundProviderId\)\) \{\s*settings\.chatProviderId = boundProviderId;/,
        'auto-switching to the first non-empty slot rebinds the chat provider');
    assert.match(app, /fetchModels, selectModel, selectQuickModels, sendMessage/,
        'selectQuickModels is exposed through appContext for ModalDialog');
});

test('single-model picks record per-slot provider bindings', () => {
    assert.match(modelSelection, /const slotProviderTargets = \{\s*qualityModel: 'qualityModelProvider',\s*balancedModel: 'balancedModelProvider',\s*fastModel: 'fastModelProvider'\s*\};/,
        'selectModel maps slot targets to their provider fields');
    assert.match(modelSelection, /settings\[slotProviderTargets\[modelSelectionTarget\.value\]\] = selectedProviderId;/);
});

// --- Task B: image-gen status + quota ---

test('ApiConfig.vue renders the image-gen card from live status and quota', () => {
    assert.match(apiConfigHtml,
        /imageGenStatus === 'connected' \? 'bg-green-500 shadow-green-200' :\s+imageGenStatus === 'checking' \? 'bg-yellow-400 animate-pulse shadow-yellow-200' :\s+imageGenStatus === 'error' \? 'bg-red-500 shadow-red-200' : 'bg-gray-300/,
        'the status dot is driven by imageGenStatus instead of a hardcoded gray');
    assert.match(apiConfigHtml, /\{\{ quotaValue \}\} 次/, 'remaining quota renders when available');
    assert.match(apiConfigHtml, /settings\.imageGenKey \? '查询失败' : '未配置密钥'/,
        'no key or a failed query falls back to readable text');
    assert.ok(!apiConfigHtml.includes('placeholder="生图服务暂不可用"'),
        'the hardcoded "unavailable" placeholder is gone from the key input');
    assert.ok(!apiConfigHtml.includes('type="password" :disabled="imageGenUnavailable"'),
        'the image-gen key input stays editable so quota can be queried');
});

test('app.mjs probes the image-gen service and folds it into checkAllStatuses', () => {
    assert.match(app, /const IMAGE_GEN_BASE_URL = 'https:\/\/nai\.sta1n\.cn';/,
        'image-gen base URL is a module-level constant');
    assert.match(app, /const checkImageGenStatus = async \(\) => \{/);
    assert.match(app, /signal => fetch\(IMAGE_GEN_BASE_URL, \{ method: 'HEAD', mode: 'no-cors', signal \}\),\s+\(\) => true/,
        'HEAD probe accepts the no-cors opaque response as connected');
    assert.match(app, /const checkAllStatuses = \(\) => \{\s+checkApiStatus\(\);\s+checkImageGenStatus\(\);\s+fetchQuota\(\);\s+\};/,
        'checkAllStatuses runs API status, image-gen status and quota');
});

test('entering the settings page silently re-checks the connection and balances', () => {
    // 2026-11-30: the accordion badge (连接失败/latency) used to show whatever
    // the last probe said, going stale silently. The view-change watcher now
    // renews it on every visit to the settings page; balances follow the
    // balance-query switch and refresh silently (no '已关闭余额查询' toast).
    // 2026-12-01: the standalone apiconfig detail page shows the same live
    // statuses, so entering it renews the probe too.
    assert.match(app, /if \(newView === 'settings' \|\| newView === 'apiconfig'\) \{\s+checkAllStatuses\(\);\s+refreshAllProviderBalances\(\{ silent: true \}\)\.catch\(\(\) => \{\}\);\s+\}/,
        'the settings/apiconfig views trigger a silent checkAllStatuses + balance refresh');
    assert.match(balanceComposable, /const refreshAllProviderBalances = async \(options = \{\}\) => \{\s+if \(!settings\.providerBalanceQueryEnabled\) \{\s+if \(!options\.silent\) showToast\('已在设置中关闭余额查询', 'info'\)/,
        'the silent flag suppresses the disabled-feature toast');
});

test('app.mjs fetchQuota restores the real getUser request and error handling', () => {
    assert.match(app, /fetch\(`\$\{IMAGE_GEN_BASE_URL\}\/api\/api\/getUser`, \{/,
        'quota is fetched from the image-gen service');
    assert.match(app, /body: JSON\.stringify\(\{ toUserId: imageGenToken \}\)/,
        'the imageGenKey is sent as toUserId');
    assert.match(app, /catch \(e\) \{\s+console\.error\('Quota fetch error:', e\);\s+quotaError\.value = true;\s+\} finally \{/,
        'network/parse failures flip quotaError instead of silently zeroing');
    assert.ok(!app.includes('不再向任何生图服务商请求配额'), 'the disabled quota stub is removed');
});

// --- STA1N onboarding (default provider + image-gen recommendation) ---

test('STA1N is the default API provider and the image-gen section recommends it', () => {
    assert.match(settingsStateSource, /const DEFAULT_API_PROVIDER_ID = 'sta1n';/,
        'new installs default to the STA1N provider');
    assert.match(settingsStateSource, /apiUrl: 'https:\/\/cdn\.sta1n\.cn\/v1',/,
        'the default API config points at the STA1N gateway');
    assert.match(apiConfigSource, /id: 'sta1n',\s+name: 'STA1N API',\s+apiUrl: 'https:\/\/cdn\.sta1n\.cn\/v1'/,
        'STA1N is the first entry of the provider catalogue');
    assert.match(apiConfigHtml, /获取生图密钥/,
        'the image-gen settings section links to the key page');
    assert.match(apiConfigHtml, /推荐 STA1N 生图服务（nai\.sta1n\.cn）/,
        'the image-gen settings section spells out the STA1N site');
    assert.ok(apiConfigHtml.includes('placeholder="STA1N-..."'),
        'the image-gen key input hints the STA1N key format');
    assert.match(apiConfigHtml, /const openExternal = async \(url\) => \{/,
        'external links open via Capacitor Browser with a window.open fallback');
    assert.match(app,
        /if \(!getImageGenProviderById\(settings\.imageGenProviderId\)\) \{\s+settings\.imageGenProviderId = imageGenProviderOptions\[0\]\?\.id \|\| '';/,
        'legacy persisted provider ids are normalized after settings load');
});

// --- custom-select dual-Vue-instance regression ---

test('ui-select imports Vue APIs from the bundler, not the global Vue instance', () => {
    assert.match(uiSelectSource, /import \{ ref, computed, nextTick, watch, onBeforeUnmount \} from 'vue';/,
        'reactivity must come from the same Vue instance as the host component tree');
    assert.ok(!uiSelectSource.includes('= Vue;'),
        'no UMD-legacy destructuring of window.Vue: refs from the other instance never trigger the host render effect, freezing the dropdown');
    assert.match(uiSelectSource, /export \{ RPHubCustomSelect \};/,
        'the ESM export stays intact');
});

test('the "获取API" link only shows while the STA1N provider is selected', () => {
    assert.match(apiConfigHtml,
        /<button type="button" v-if="selectedApiProvider\.id === 'sta1n'"\s+@click="openExternal\('https:\/\/cdn\.sta1n\.cn\/keys'\)"/,
        'the key-page shortcut is conditional on the STA1N provider');
});

test('the generation settings section collapses as an in-page accordion', () => {
    assert.match(apiConfigHtml, /const genSectionOpen = ref\(false\);/,
        'generation section starts collapsed');
    assert.match(apiConfigHtml, /@click="genSectionOpen = !genSectionOpen"/,
        'the section header toggles the accordion');
    assert.match(apiConfigHtml, /gridTemplateRows: genSectionOpen \? '1fr' : '0fr'/,
        'cards stay mounted and animate open/closed via grid-template-rows');
    // 2026-11-25: the clip is conditional now. It must be on while collapsed
    // (so the row height animates cleanly) but off while open, otherwise the
    // help popovers inside the card get cut off at the card edge.
    assert.match(apiConfigHtml, /:class="\['min-h-0', genSectionOpen \? '' : 'overflow-hidden'\]"/,
        'collapsing clips the content, expanding releases it for the help popovers');
});
// --- 2026-09-06: removed the "当前绑定" teal summary card ---
// The card duplicated the quick-settings slot selector (槽位 1/2/3) and the
// two could disagree in practice, so it was removed outright.  Lock the
// removal and its dead computed properties.

test('ApiConfig.vue no longer renders the duplicate binding summary card', () => {
    assert.ok(!apiConfigHtml.includes('api-binding-summary'),
        'the teal binding summary card must stay removed');
    assert.ok(!apiConfigHtml.includes('换聊天模型'),
        'the card\'s model-switch shortcut must not come back');
    assert.ok(!apiConfigHtml.includes('chatBindingLabel'),
        'chatBindingLabel has no other consumer and must stay removed');
    assert.ok(!apiConfigHtml.includes('embeddingBindingLabel'),
        'embeddingBindingLabel has no other consumer and must stay removed');
    assert.ok(!app.includes('const chatBindingLabel = computed('),
        'app.mjs must not define the removed chatBindingLabel computed');
    assert.ok(!app.includes('const embeddingBindingLabel = computed('),
        'app.mjs must not define the removed embeddingBindingLabel computed');
    // memoryProviderLabel survives — MemoryPanel.vue still consumes it.
    assert.ok(app.includes('memoryProviderSelectOptions, memoryProviderLabel,'),
        'memoryProviderLabel must stay exposed for MemoryPanel.vue');
});
