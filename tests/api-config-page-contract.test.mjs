// Contract tests for the API 连接与服务 standalone page (2026-12-01).
//
// The settings accordion became a detail view (currentView === 'apiconfig')
// following the UsageStatsPanel pattern, with the plan-B connection wizard
// layout (documents/API连接与服务独立页工程方案.md, approved 2026-11-30):
//   1. three-step wizard — provider chips → API key → models;
//   2. service-status digest rows, auto-probed on page entry;
//   3. advanced accordion group with per-header summaries.
// Dual entry per the maintainer ruling: a settings link row (keeps the live
// apiBadge) on narrow screens, a sidebar button on wide ones. This file locks
// the page-level structure; the widget-level contracts stay in their original
// files, re-pointed at ApiConfigPage.vue.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { tabOfView } from '../src/modules/tab-navigation.mjs';

const read = (path) => readFile(new URL(path, import.meta.url), 'utf8');

const [page, app, indexHtml, settingsPanel, sideNav, styles, providerConfig] = await Promise.all([
    read('../src/components/views/ApiConfigPage.vue'),
    read('../src/modules/app.mjs'),
    read('../index.html'),
    read('../src/components/views/SettingsPanel.vue'),
    read('../src/components/common/SideNav.vue'),
    read('../assets/css/styles.css'),
    // The provider glue moved here in arch slimming C5.
    read('../src/composables/useProviderConfig.mjs'),
]);

test('the standalone page exists, is mounted and belongs to the settings tab', () => {
    assert.ok(indexHtml.includes('<api-config-page v-if="currentView === \'apiconfig\' || pageOriginHold.includes(\'apiconfig\')" data-page-view="apiconfig" :class="pageEnterFxClass(\'apiconfig\')"></api-config-page>'),
        'index.html mounts the page for the apiconfig view (P2 hold + ghost hook + enter hold)');
    assert.match(app, /const AsyncApiConfigPage = defineAsyncComponent\(\(\) => import\('\.\.\/components\/views\/ApiConfigPage\.vue'\)\);/,
        'app.mjs loads the page lazily like the other views');
    assert.match(app, /ApiConfigPage: AsyncApiConfigPage,/,
        'the PascalCase name is registered');
    assert.match(app, /'api-config-page': AsyncApiConfigPage,/,
        'the kebab alias is registered like the other kebab aliases');
    assert.equal(tabOfView('apiconfig'), 'settings',
        'the detail view belongs to the settings tab (back stack, tab routing)');
    assert.match(page, /<settings-page-header title="API 连接与服务" @back="goBack">/,
        'the page header goes through the shared back helper');
});

test('the wizard keeps the three steps in provider → key → model order', () => {
    const providerAt = page.indexOf('<span class="apiw-step-title">API 提供商</span>');
    const keyAt = page.indexOf('<span class="apiw-step-title">API Key</span>');
    const modelAt = page.indexOf('<span class="apiw-step-title">选择模型</span>');
    assert.ok(providerAt > -1 && keyAt > -1 && modelAt > -1, 'all three step titles exist');
    assert.ok(providerAt < keyAt && keyAt < modelAt, 'provider → key → model order');
    // Step headers carry inline state (e.g. DeepSeek · 已连接 / 识图未配置).
    assert.match(page, /class="apiw-step-state" :class="\{ 'is-ok': apiwProviderState\.ok \}"/,
        'step 1 shows the live connection state inline');
    assert.match(page, /识图未配置/,
        'step 3 warns inline when the vision model is missing');
    // Steps complete into check-marked circles joined by the connector line.
    assert.match(page, /class="apiw-step" :class="\{ 'is-done': apiwStep1Done \}"/, 'step 1 tracks completion');
    assert.match(page, /class="apiw-step" :class="\{ 'is-done': apiwStep2Done \}"/, 'step 2 tracks completion');
    assert.match(page, /class="apiw-step" :class="\{ 'is-done': apiwStep3Done \}"/, 'step 3 tracks completion');
    assert.match(styles, /\.apiw-step\.is-done::before \{/, 'the connector line recolors for done steps');
    // Provider chips: filtered+renamed built-ins + custom entries, key dots,
    // plus the "+ 新建" chip (2026-12-01 maintainer call — supersedes the
    // plan's no-add rule; it appends to settings.customApiProviders).
    assert.match(page, /v-for="\(provider, i\) in builtinProviderOptions"/, 'built-in providers render as chips (P4 stagger index)');
    assert.match(page, /v-for="\(provider, i\) in customApiProviderOptions"/, 'custom providers render as chips (P4 stagger index)');
    assert.match(page, /class="apiw-chip-key" title="已配置 Key"/, 'chips show the per-provider key dot');
    assert.match(page, /@click="addCustomProvider"\s+class="apiw-chip apiw-chip--add" title="新建自定义供应商"/,
        'the + 新建 chip appends a custom provider');
    assert.ok(page.includes('<span class="apiw-chip-name">新建</span>'), 'the add chip is labeled 新建');
    // Long-press / right-click menu (2026-12-01, second ruling): every chip
    // gets 重命名; dynamic entries also 删除, built-ins 隐藏. Built-in chips
    // iterate the override-aware builtinProviderOptions list, not the raw
    // catalogue. Delete/hide arms with a two-tap confirm inside the menu.
    assert.match(page, /v-for="\(provider, i\) in builtinProviderOptions"/, 'built-in chips render the filtered + renamed list');
    assert.match(page, /@pointerdown="onChipPressStart\(\$event, provider, 'builtin'\)"/, 'built-in chips start the long-press timer');
    assert.match(page, /@pointerdown="onChipPressStart\(\$event, provider, 'custom'\)"/, 'custom chips start the long-press timer');
    assert.match(page, /@contextmenu\.prevent="onChipContextMenu\(\$event, provider, 'builtin'\)"/, 'built-in chips open the menu on right-click');
    assert.match(page, /class="apiw-menu-backdrop" @pointerdown="closeChipMenu"/, 'the menu dismisses on outside press');
    assert.match(page, /chipMenu\.armed \? \(chipMenu\.kind === 'builtin' \? '确认隐藏' : '确认删除'\)/, 'remove arms with a two-tap confirm');
    assert.match(page, /@keydown="onRenameKeydown"/, 'rename input uses the composition-aware keydown handler');
    assert.match(page, /v-if="hiddenProviderCount > 0/, 'hidden built-ins get a restore entry point');
    assert.match(page, /Array\.isArray\(ctx\?\.settings\?\.hiddenApiProviders\)/, 'the restore counter reads settings through ctx (setup closures have no settings binding)');
    assert.match(providerConfig, /const renameProvider = \(id, name\) => \{/, 'rename action exists (id-targeted)');
    assert.match(providerConfig, /const removeProvider = \(id\) => \{/, 'remove action exists (dynamic delete / built-in hide)');
    assert.match(providerConfig, /const restoreHiddenProviders = \(\) => \{/, 'restore action exists');
    assert.match(app, /selectApiProvider, addCustomProvider, renameProvider, removeProvider, restoreHiddenProviders,/,
        'the actions are exposed through appContext');
    // The menu flows invoke the actions from setup closures, where the ctx
    // spread is NOT in lexical scope — they must hop through ctx (a free
    // identifier here is a runtime ReferenceError Vue swallows silently).
    assert.match(page, /ctx\?\.renameProvider\?\.\(/, 'rename hops through appContext');
    assert.match(page, /ctx\?\.removeProvider\?\.\(/, 'remove hops through appContext');
    assert.match(page, /ctx\?\.restoreHiddenProviders\?\.\(/, 'restore hops through appContext');
    assert.match(page, /ctx\?\.selectApiProvider\?\.\(/, 'the tap handler hops through appContext too (no bare ctx identifiers in closures)');
    // The key step keeps the description line.
    assert.ok(page.includes('仅保存在本机，不随对话发送。提供商切换后 Key 分开记忆。'),
        'the key privacy description is carried over');
});

test('the service status section auto-probes on page entry', () => {
    assert.ok(page.includes('服务状态 · 打开页面自动检测'),
        'the section header names the auto-probe behavior');
    assert.match(page, /@click="refreshBalances"/, '刷新余额 lives in the section header');
    assert.match(app, /if \(newView === 'settings' \|\| newView === 'apiconfig'\) \{\s+checkAllStatuses\(\);\s+refreshAllProviderBalances\(\{ silent: true \}\)\.catch\(\(\) => \{\}\);\s+\}/,
        'the view watcher silently re-checks connection and balances for apiconfig');
});

test('both entries point at the page and the settings row keeps the badge', () => {
    // Narrow screens: link row in the settings connection group, with badge.
    assert.match(settingsPanel, /@click="currentView = 'apiconfig'"\s+class="settings-accordion-trigger settings-link-row settings-link-row--narrow"/,
        'the settings link row is the narrow-screen entry');
    const rowAt = settingsPanel.indexOf("@click=\"currentView = 'apiconfig'\"");
    const rowEnd = settingsPanel.indexOf('</button>', rowAt);
    const row = settingsPanel.slice(rowAt, rowEnd);
    assert.ok(row.includes('settings-accordion-title">API 连接与服务<'), 'the row keeps the old title');
    assert.ok(row.includes('settings-accordion-description">提供商、密钥与模型服务<'), 'the row keeps the old description');
    assert.ok(row.includes(':class="apiBadge.className"'), 'the row keeps the live apiBadge');
    assert.ok(row.includes('d="M9 5l7 7-7 7"'), 'a right chevron marks it as a link');
    // Wide screens: sidebar button next to 用量统计.
    assert.match(sideNav, /@click="currentView = 'apiconfig'"/, 'the sidebar lists the page');
    assert.match(sideNav, /title="API 连接"/, 'the sidebar button is titled API 连接');
    assert.match(sideNav, /currentView === 'apiconfig' \? 'bg-primary-50 text-primary-700'/,
        'the sidebar button highlights when active');
    const usageAt = sideNav.indexOf("currentView = 'usage'");
    const apiAt = sideNav.indexOf("currentView = 'apiconfig'");
    assert.ok(usageAt > -1 && apiAt > usageAt, 'the sidebar button sits next to 用量统计');
});

test('the advanced group stays collapsed with per-header summaries', () => {
    assert.match(page, /const chatParamsOpen = ref\(false\);/, '聊天参数 defaults collapsed');
    assert.match(page, /const genSectionOpen = ref\(false\);/, '生图设置 defaults collapsed');
    assert.match(page, /const balanceGuardOpen = ref\(false\);/, '余额提醒 defaults collapsed');
    assert.match(page, /const chatParamsSummary = computed/, '聊天参数 header summary exists');
    assert.match(page, /const imageGenSummary = computed/, '生图设置 header summary exists');
    assert.match(page, /class="apiw-sub-summary">\{\{ chatParamsSummary \}\}/, 'the summary renders in the header');
});

test('the old accordion component is gone (no dual-source drift)', async () => {
    const exists = async (path) => {
        try {
            await readFile(new URL(path, import.meta.url), 'utf8');
            return true;
        } catch {
            return false;
        }
    };
    assert.equal(await exists('../src/components/settings/ApiConfig.vue'), false,
        'ApiConfig.vue must stay deleted');
    assert.ok(!app.includes("components/settings/ApiConfig.vue"), 'app.mjs must not reference the deleted component');
    assert.ok(!settingsPanel.includes('api-settings-panel'), 'the settings accordion mount is gone');
    assert.ok(!settingsPanel.includes('settingsSectionsOpen.api'), 'the accordion open-state key is gone');
});
