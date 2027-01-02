import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

// Contract tests for the "墨韵·造梦" (Moyun) novel workshop standalone page and
// its host-app integration (documents/墨韵造梦移植工程方案.md §7 checklist).
// The page is NOT processed by Vite, so these are text-assertion contracts on
// the raw sources, mirroring tests like tailwind-content-contract.

const read = (url) => readFile(url, 'utf8').then(s => s.replace(/\r\n/g, '\n'));
const NOVEL_PAGE = new URL('../novel/index.html', import.meta.url);
const NOVEL_API_UTILS = new URL('../assets/js/novel-api-utils.js', import.meta.url);
const APP = new URL('../src/modules/app.mjs', import.meta.url);

test('novel page exists and stays fully offline (no CDN or remote resources)', async () => {
    const page = await read(NOVEL_PAGE);
    for (const host of ['unpkg.com', 'cdn.tailwindcss.com', 'jsdelivr', 'fonts.googleapis.com', 'fonts.gstatic.com', 'picui']) {
        assert.ok(!page.includes(host), `novel page must not reference ${host}`);
    }
    assert.ok(!/<(script|link)[^>]+(src|href)="https?:/i.test(page), 'script/link tags must use local relative paths only');
});

test('novel page loads vendored dependencies only', async () => {
    const page = await read(NOVEL_PAGE);
    for (const ref of [
        '../assets/vendor/vue.global.prod.js',
        '../assets/vendor/marked.umd.js',
        '../assets/js/novel-api-utils.js',
        '../assets/generated/novel.css'
    ]) {
        assert.ok(page.includes(ref), `novel page must reference ${ref}`);
    }
});

test('novel page keeps the upstream attribution header (D7: sole attribution spot)', async () => {
    const page = await read(NOVEL_PAGE);
    assert.ok(page.includes('STA1N'), 'upstream attribution (STA1N) must remain');
    assert.ok(page.includes('墨韵·造梦'), 'original project title must remain');
});

test('novel page persists through the NOVEL_STORAGE bridge and whitelisted keys only', async () => {
    const page = await read(NOVEL_PAGE);
    for (const marker of ['NOVEL_STORAGE_GET', 'NOVEL_STORAGE_SET', 'NOVEL_STORAGE_RESULT']) {
        assert.ok(page.includes(marker), `page must implement the ${marker} protocol`);
    }
    assert.match(page, /const NOVEL_LIBRARY_STORAGE_KEY = 'novel_library';/, 'library key must stay novel_library');
    assert.match(page, /const NOVEL_SETTINGS_STORAGE_KEY = 'novel_settings';/, 'settings key must stay novel_settings');
    // standalone fallback: window.parent === window -> IndexedDB for library data
    assert.match(page, /const isEmbeddedInHost = \(\) => window\.parent !== window;/, 'embedded detection must stay intact');
    assert.ok(page.includes("indexedDB.open('RPHubDB')"), 'standalone fallback must use the RPHubDB IndexedDB');
    // upstream postMessage handshake and localStorage are removed (D10)
    assert.ok(!page.includes('REQUEST_RPHUB_API_SETTINGS'), 'upstream API-settings handshake must be removed');
    assert.ok(!page.includes('localStorage'), 'page must not use localStorage');
});

test('novel page never persists API keys locally (embedded: bridge, standalone: memory-only)', async () => {
    const page = await read(NOVEL_PAGE);
    // settings saver bails out when standalone (keys stay memory-only) and
    // otherwise round-trips through the bridge into the host secret channel
    assert.match(
        page,
        /const saveNovelSettings = async \(\) => \{\s*if \(!isEmbeddedInHost\(\)\) return;/,
        'settings saver must be a no-op when standalone (keys stay memory-only)'
    );
    assert.match(page, /novelStorageSet\(NOVEL_SETTINGS_STORAGE_KEY/, 'settings are saved through the storage bridge');
});

test('novel-api-utils exposes the slim upstream transport surface (D9)', async () => {
    const src = await read(NOVEL_API_UTILS);
    for (const marker of ['RPHubApiClient', 'requestChatCompletion', 'requestJson', 'buildApiEndpoint', 'extractNativeReasoning', 'isNativeReasoningPart', 'extractApiErrorMessage', 'formatApiErrorMessage', 'getApiUsagePayload']) {
        assert.ok(src.includes(marker), `transport must expose ${marker}`);
    }
    assert.ok(src.includes('STA1N'), 'upstream attribution must remain');
    assert.ok(src.includes('CC BY-NC 4.0'), 'license note must remain');
});

test('novel view is wired into the host app (panel mount, nav entry, async chunk)', async () => {
    const html = await read(new URL('../index.html', import.meta.url));
    assert.ok(html.includes("<novel-panel v-if=\"currentView === 'novel' || pageOriginHold.includes('novel')\" data-page-view=\"novel\" :class=\"pageEnterFxClass('novel')\"></novel-panel>"), 'index.html must mount the novel panel (P2 hold + ghost hook)');
    const nav = await read(new URL('../src/components/common/SideNav.vue', import.meta.url));
    assert.ok(nav.includes("currentView = 'novel'"), 'SideNav must offer the novel view');
    const app = await read(APP);
    assert.match(app, /const AsyncNovelPanel = defineAsyncComponent\(\(\) => import\('\.\.\/components\/views\/NovelPanel\.vue'\)\);/, 'novel panel must be an async chunk');
    assert.ok(app.includes('NovelPanel: AsyncNovelPanel'), 'components must register the novel panel');
    assert.ok(app.includes("const novelUrl = ref('./novel/index.html');"), 'novel iframe URL state must exist');
    assert.ok(app.includes('isNovelLoading') && app.includes('onNovelLoad'), 'novel loading state must exist');
    assert.match(app, /newView === 'novel'/, 'view watcher must refresh the novel iframe');
    assert.ok(app.includes('isNovelLoading, novelUrl, onNovelLoad, // Novel exports'), 'ctx must export the novel view state');
});

test('novel build wiring: tailwind config, build:css third pass, build-web copy', async () => {
    const config = await read(new URL('../tailwind.novel.config.cjs', import.meta.url));
    assert.ok(config.includes('./novel/index.html'), 'tailwind config must scan the novel page');
    assert.ok(config.includes('./assets/js/novel-api-utils.js'), 'tailwind config must scan the transport file');
    assert.ok(config.includes('Noto Serif SC'), 'font stacks must follow D8 (system serif, no webfont files)');
    const pkg = JSON.parse(await read(new URL('../package.json', import.meta.url)));
    const buildCss = pkg.scripts['build:css'];
    assert.ok(buildCss.includes('tailwind.novel.config.cjs') && buildCss.includes('assets/generated/novel.css'), 'build:css must emit novel.css as the third pass');
    const buildWeb = await read(new URL('../scripts/build-web.mjs', import.meta.url));
    assert.match(buildWeb, /path\.join\(root, 'novel'\)/, 'build-web must copy the novel page into dist');
});

test('host app answers the novel storage bridge with a strict whitelist', async () => {
    const app = await read(APP);
    for (const marker of ['NOVEL_STORAGE_GET', 'NOVEL_STORAGE_SET', 'NOVEL_STORAGE_RESULT']) {
        assert.ok(app.includes(marker), `host listener must implement ${marker}`);
    }
    assert.match(app, /const NOVEL_STORAGE_ALLOWED_KEYS = \['novel_library', 'novel_settings'\];/, 'host must whitelist exactly the two novel keys');
    assert.ok(app.includes("document.querySelector('iframe[src*=\"novel/index.html\"]')"), 'host must verify the sender is the novel iframe');
    assert.ok(app.includes('window.addEventListener(\'message\', handleNovelStorageRequest)'), 'bridge listener must be registered');
    assert.ok(app.includes('await RPHStorage.get(data.key)'), 'GET must round-trip through RPHStorage');
    assert.ok(app.includes('await RPHStorage.set(data.key, data.value)'), 'SET must round-trip through RPHStorage');
});

test('novel_settings rides the secret channel (storage-repository gate)', async () => {
    const repo = await read(new URL('../src/modules/storage-repository.mjs', import.meta.url));
    assert.match(repo, /isSecretBearingKey = key => [^\n]*novel_settings/, 'secret-bearing gate must include novel_settings');
});

// Issue #17 follow-up (2027-01-02): embedded in the app, the page used to keep
// its own provider list and key inputs, so what「API 连接与服务」set up never
// reached it ("暂无可用供应商"). The host now posts the model pool as
// SYNC_SETTINGS.modelPool, the same rows the character workshop reads.
test('host posts the model pool to the novel iframe on ready and on load', async () => {
    const app = await read(APP);
    assert.match(
        app,
        /const syncPoolToNovel = \(\) => \{\s+const iframe = document\.querySelector\('iframe\[src\*="novel\/index\.html"\]'\);\s+if \(iframe && iframe\.contentWindow\) \{\s+iframe\.contentWindow\.postMessage\(\{ type: 'SYNC_SETTINGS', modelPool: buildWorkshopPool\(settings, \{ getProviderDisplayName, describeProvider \}\) \}, '\*'\);/,
        'the novel sync carries the resolved pool rows'
    );
    assert.ok(app.includes("if (event.data && event.data.type === 'NOVEL_READY') syncPoolToNovel();"), 'the page asks for the pool when it is up');
    assert.match(app, /const onNovelLoad = \(\) => \{\s+isNovelLoading\.value = false;\s+syncPoolToNovel\(\);\s+\};/, 'the iframe load re-syncs the pool');
});

test('novel page takes providers and models from the host pool, and keeps its own config for standalone', async () => {
    const page = await read(NOVEL_PAGE);
    // Incoming rows: normalized, then the provider list is rebuilt around them.
    assert.match(page, /hostPool\.value = normalizeHostPool\(data\.modelPool\);\s+apiProviders\.value = buildProviders\(\);/, 'a sync replaces the pool and rebuilds the providers');
    assert.ok(page.includes("window.parent.postMessage({ type: 'NOVEL_READY' }, '*')"), 'the page announces itself to the host');
    assert.match(page, /const isPoolProvider = provider => Boolean\(provider && provider\.fromHost\);/, 'pool providers are told apart from the page\'s own');
    // Providers: one per provider with pool entries, carrying the host endpoint + key;
    // the page's own definitions only show when configured here.
    assert.match(page, /apiKey: provider\.fromHost\s+\? rowOf\(provider\.id\)\.apiKey \|\| ''/, 'a pool provider carries the host key');
    assert.match(page, /\.filter\(provider => provider\.fromHost\s+\/\/[^\n]*\n\s+\/\/[^\n]*\n\s+\/\/[^\n]*\n\s+\|\| provider\.apiKey\s+\|\| \(\(provider\.id === 'custom' \|\| provider\.id === 'custom2'\) && provider\.apiUrl\)\s+\|\| \(!hostPool\.value\.length && provider\.id !== 'custom' && provider\.id !== 'custom2'\)\);/, 'own entries without a key or custom URL hide once a pool is in reach');
    // Models: the pool entries of the provider, never /models, for pool providers.
    assert.match(page, /availableModels\.value = provider\.fromHost \? poolModelsFor\(provider\.id\) : \[\];/, 'selecting a pool provider lists its pool entries');
    assert.match(page, /const fetchModels = async \(\) => \{\s+if \(isPoolProvider\(selectedApiProvider\.value\)\) \{\s+availableModels\.value = poolModelsFor\(selectedApiProvider\.value\.id\);\s+return;\s+\}/, 'refreshing a pool provider does not call /models');
    // Defaults: nothing usable chosen → the chat model's provider and model.
    assert.match(page, /const lead = hostPool\.value\.find\(row => row\.chat\) \|\| hostPool\.value\[0\];/, 'the chat model leads the defaults');
    assert.match(page, /availableModels\.value = provider\?\.fromHost \? poolModelsFor\(providerId\) : \[\];\s+applyPoolDefaults\(\);/, 'loading a book refills pool models and applies the defaults');
    // Keys: a pool provider's endpoint and key are never copied into novel_settings.
    assert.match(page, /if \(isPoolProvider\(selectedApiProvider\.value\)\) \{\s+persistable\.apiUrl = '';\s+persistable\.apiKey = '';\s+\}/, 'host credentials stay in the host');
    // UI: the key / URL inputs step aside for pool providers.
    assert.match(page, /<div v-if="isPoolProvider\(selectedApiProvider\)" class="text-xs text-stone-500 leading-relaxed">\s+供应商与 Key 由主应用「API 连接与服务」统一管理/, 'pool providers explain where they are managed');
    assert.match(page, /<template v-else>\s+<div v-if="isCustomProvider\(selectedApiProvider\)">/, 'own providers keep the URL and key inputs');
    assert.ok(page.includes('isCustomProvider, isPoolProvider, apiKeyDraft, customUrlDraft,'), 'the template can ask whether a provider is pool-backed');
});

test('novel page pool helpers: rows are reshaped and models grouped per provider', async () => {
    const page = await read(NOVEL_PAGE);
    const start = page.indexOf('const poolModelsFor = ');
    const end = page.indexOf('// With nothing usable chosen');
    assert.ok(start !== -1 && end !== -1 && start < end, 'the helper block is where the test expects it');
    const helpers = new Function('hostPool', `${page.slice(start, end)}\nreturn { poolModelsFor, normalizeHostPool };`);
    const api = helpers({ value: [] });
    assert.deepEqual(api.normalizeHostPool([
        { id: 'deepseek-chat', providerId: 'deepseek', label: '', providerName: 'DeepSeek', chat: 'yes' },
        { id: '', providerId: 'deepseek' },
        { id: 'glm-5' },
        null, 'junk'
    ]), [
        { id: 'deepseek-chat', label: 'deepseek-chat', providerId: 'deepseek', providerName: 'DeepSeek', apiUrl: '', apiKey: '', chat: false }
    ], 'rows without id or provider are dropped; the rest take known string fields');
    assert.deepEqual(api.normalizeHostPool(undefined), []);
    assert.deepEqual(api.normalizeHostPool({ id: 'x' }), []);

    const withPool = helpers({ value: [
        { id: 'deepseek-reasoner', providerId: 'deepseek', label: '推理' },
        { id: 'deepseek-chat', providerId: 'deepseek', label: 'deepseek-chat' },
        { id: 'glm-5', providerId: 'sta1n', label: 'glm-5' }
    ] });
    assert.deepEqual(withPool.poolModelsFor('deepseek'), [{ id: 'deepseek-chat', label: 'deepseek-chat' }, { id: 'deepseek-reasoner', label: '推理' }], 'sorted by id');
    assert.deepEqual(withPool.poolModelsFor('sta1n'), [{ id: 'glm-5', label: 'glm-5' }]);
    assert.deepEqual(withPool.poolModelsFor('ghost'), []);
});
