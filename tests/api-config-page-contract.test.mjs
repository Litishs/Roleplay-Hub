// Contract tests for the API 连接与服务 standalone page (2026-12-01).
//
// The settings accordion became a detail view (currentView === 'apiconfig')
// following the UsageStatsPanel pattern. Its top half was the plan-B
// three-step wizard until 2026-12-26, when the model pool replaced it with
// the provider pane (documents/供应商与模型池-工程方案.md): provider list,
// drill-in detail, add / edit sheets. What stays from the original layout:
//   1. service-status digest rows, auto-probed on page entry;
//   2. advanced accordion group with per-header summaries.
// Dual entry per the maintainer ruling: a settings link row (keeps the live
// apiBadge) on narrow screens, a sidebar button on wide ones. This file locks
// the page-level structure; the widget-level contracts stay in their original
// files, re-pointed at ApiConfigPage.vue.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { tabOfView } from '../src/modules/tab-navigation.mjs';

const read = (path) => readFile(new URL(path, import.meta.url), 'utf8');

const [page, app, indexHtml, settingsPanel, sideNav, providerConfig] = await Promise.all([
    read('../src/components/views/ApiConfigPage.vue'),
    read('../src/modules/app.mjs'),
    read('../index.html'),
    read('../src/components/views/SettingsPanel.vue'),
    read('../src/components/common/SideNav.vue'),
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
    // The header routes through onHeaderBack: with the provider drill-in or
    // a sheet open it closes that layer first, then leaves via the shared
    // goBack helper (2026-12-29 sub-view ruling).
    assert.match(page, /<settings-page-header v-show="providerPane.isWide \|\| !providerPane.detailOpen" title="API 连接与服务" @back="onHeaderBack">/,
        'the page header steps aside for the drill-in and goes through onHeaderBack');
    assert.match(page, /ctx\.goBack\(\);/,
        'onHeaderBack still lands on the shared back helper');
});

test('the wizard became the provider pane: list, drill-in detail, sheets', async () => {
    const [pane, detail, paneSource] = await Promise.all([
        read('../src/components/api/ApiProviderPane.vue'),
        read('../src/components/api/ApiProviderDetail.vue'),
        read('../src/composables/useProviderPane.mjs')
    ]);
    // 2026-12-26 (model pool): the three-step wizard is gone. The page mounts
    // one pane and provides it, as a narrowed context, the reactive composable
    // instance app.mjs created — never the whole appContext, so the consumer
    // count stays at its cap.
    assert.match(page, /<api-provider-pane><\/api-provider-pane>/,
        'the page mounts the provider pane');
    assert.match(page, /const providerPane = ctx\?\.providerPane \|\| \{\};/, 'the pane instance arrives through appContext');
    assert.match(page, /provide\("providerPane", providerPane\);/, 'the page provides the narrowed context');
    assert.match(pane, /const pane = inject\("providerPane"\);/, 'the pane injects the narrowed context, not appContext');
    assert.match(detail, /const pane = inject\("providerPane"\);/, 'the detail injects the narrowed context, not appContext');
    assert.match(app, /const providerPane = Vue\.reactive\(useProviderPane\(\{/, 'app.mjs creates the pane next to the provider glue');
    assert.match(app, /setPoolVision, catalogModels, providerPane,/, 'the pane is exposed through appContext');
    assert.doesNotMatch(page, /apiw-step|apiw-chip|qualityModel|balancedModel|fastModel|hiddenApiProviders|restoreHiddenProviders/,
        'no wizard, slot or hide/restore leftovers on the page');
    // List rows = the added providers only; a tap selects and (on phones)
    // drills into the detail, which steps aside for the list again.
    assert.match(pane, /v-for="\(row, i\) in pane\.rows"/, 'rows come from the pane composable');
    assert.match(pane, /v-show="pane\.isWide \|\| !pane\.detailOpen" class="mp-side"/, 'the list column hides while drilled in');
    assert.match(pane, /v-show="pane\.isWide \|\| pane\.detailOpen" class="mp-main"/, 'the detail column shows when drilled in or wide');
    assert.match(paneSource, /const onRowTap = \(row\) => \{\s*selectApiProvider\(row\.provider\);\s*detailOpen\.value = true;/,
        'a row tap selects the provider and opens its detail');
    assert.match(page, /v-show="providerPane\.isWide \|\| !providerPane\.detailOpen" class="space-y-2\.5">/,
        'the advanced group steps aside while the phone detail is open');
    // 「添加供应商」 replaces the built-in chips + hide / restore: the sheet
    // offers the not-yet-added built-ins and the custom entry.
    assert.match(pane, /v-for="row in pane\.addRows"[^>]*@click="pane\.addBuiltin\(row\)"/, 'not-yet-added built-ins are offered');
    assert.match(pane, /@click="pane\.addCustom\(\)"/, 'the custom entry appends a provider');
    assert.match(paneSource, /const addBuiltin = \(row\) => \{ addProvider\(row\.id\); afterAdd\(\); \};/,
        'adding a built-in goes through addProvider and lands in its detail');
    assert.match(providerConfig, /const addProvider = \(providerId\) => \{/, 'add action exists');
    assert.match(providerConfig, /const renameProvider = \(id, name\) => \{/, 'rename action exists (id-targeted)');
    assert.match(providerConfig, /const removeProvider = \(id\) => \{/, 'remove action exists');
    assert.match(app, /selectApiProvider, addCustomProvider, addProvider, renameProvider, removeProvider,/,
        'the actions are exposed through appContext');
    // Long-press / right-click menu: 重命名 + 移除 with a two-tap confirm
    // that spells out the key + models deletion.
    assert.match(pane, /@pointerdown="onPressStart\(\$event, row\)"/, 'rows start the long-press timer');
    assert.match(pane, /@contextmenu\.prevent="onContextMenu\(\$event, row\)"/, 'right-click opens the menu');
    assert.match(pane, /class="apiw-menu-backdrop" @pointerdown="pane\.closeMenu"/, 'the menu dismisses on outside press');
    assert.match(pane, /\{ 'is-armed': pane\.menu\.armed \}/, 'remove arms with a two-tap confirm');
    assert.match(pane, /\{ 'is-flip-x': pane\.menu\.flipX, 'is-flip-y': pane\.menu\.flipY \}/, 'the menu flips with the press clamp');
    assert.match(pane, /确认移除/, 'the armed state asks for a confirmation');
    assert.match(pane, /class="apiw-menu-note"/, 'the armed state notes what the removal deletes');
    assert.match(paneSource, /renameProvider\(target\.id, renameDraft\.value\)/, 'rename hops through providerConfig');
    assert.match(paneSource, /removeProvider\(current\.id\)/, 'remove hops through providerConfig');
    // Sheets: the catalogue one dismisses on the scrim, the three forms do not.
    assert.match(pane, /<div class="mp-scrim" @pointerdown="onScrim"><\/div>/, 'the scrim is the sheet backdrop');
    assert.match(pane, /if \(pane\.sheet === 'addProvider'\) pane\.closeSheet\(\);/, 'only the catalogue sheet closes on a scrim tap');
    assert.match(pane, /if \(event\.isComposing \|\| event\.keyCode === 229\) return;/, 'Enter / Escape wait for the IME');
    // The detail keeps the key step's description line and the key editor.
    assert.ok(detail.includes('仅保存在本机，不随对话发送。供应商之间 Key 分开记忆。'),
        'the key privacy description is carried over');
    assert.match(detail, /v-for="row in pane\.modelRows"/, 'the model card lists the pool entries');
    assert.match(detail, /@change="pane\.togglePoolEntry\(pane\.detail\.id, row\.id\)"/, 'the row switch toggles the pool entry');
    assert.match(detail, /@click="pane\.openAddModel\(\)"/, 'the model card opens the add-model sheet');
    assert.match(detail, /@click="pane\.openEdit\(row\.id\)"/, 'the pencil opens the edit sheet');
    assert.match(pane, /@click="pane\.toggleCatalog\(row\.id\)"/, 'catalogue rows toggle pool membership');
    assert.match(pane, /@keydown="onSheetKey\(\$event, pane\.submitManual\)"/, 'a typed-in model name adds on Enter');
});

test('the Android back key unwinds the pane before leaving the page', async () => {
    // The pane registers its layers (menu → sheet → phone drill-in) through
    // modules/page-overlay.mjs while the page is mounted.
    const pageOverlay = await read('../src/modules/page-overlay.mjs');
    assert.match(pageOverlay, /export const pageOverlayOpen = \(\) => probes\.some\(\(\[isOpen\]\) => isOpen\(\)\);/);
    assert.match(pageOverlay, /export const closePageOverlay = \(\) => \{/, 'one press peels one layer');
    assert.match(page, /unregisterOverlay = registerPageOverlay\(\[/, 'the page registers its overlay probe on mount');
    assert.match(page, /onBeforeUnmount\(\(\) => unregisterOverlay\(\)\);/, 'and unregisters it on unmount');
    // Root stack: the page probes sit ahead of every root overlay (only the
    // global confirm dialog outranks them).
    assert.match(app, /\[\(\) => pageOverlayOpen\(\), \(\) => closePageOverlay\(\)\],/,
        'app.mjs consults the page probes');
    assert.ok(app.indexOf('[() => pageOverlayOpen()') < app.indexOf('[() => showModelSelector.value'),
        'a page sheet closes before the root model selector is considered');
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
    assert.match(page, /class="apiw-sub-summary truncate">\{\{ chatParamsSummary \}\}/, 'the summary renders in the header (truncated)');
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
