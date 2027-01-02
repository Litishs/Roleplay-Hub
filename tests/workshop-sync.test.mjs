// Issue #17: the character-card workshop's model picker showed "未设置" for
// every row on 3.6.0. The model pool (2026-12-26) retired the quality /
// balanced / fast slot fields the page read off SYNC_SETTINGS, and the page
// was sending requests to the provider the settings page was browsing, not
// the one the chosen model belongs to. The host now resolves every enabled
// pool entry into a self-contained row (model, provider, endpoint, key).
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { buildWorkshopPool } from '../src/modules/workshop-sync.mjs';

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), 'utf8');

// A two-provider pool the way useModelSelection lists it: DeepSeek is the
// chat provider, a custom relay holds an aliased entry.
const settings = () => ({
    apiProviderId: 'zhipu',
    chatProviderId: 'deepseek',
    model: 'deepseek-chat',
    modelPool: {
        deepseek: [
            { id: 'deepseek-chat', on: true, alias: '', vision: false },
            { id: 'deepseek-reasoner', on: true, alias: '推理', vision: false },
            { id: 'deepseek-coder', on: false, alias: '', vision: false }
        ],
        'custom_dyn_2': [
            { id: 'gpt-4o', on: true, alias: '', vision: true }
        ],
        ghost: [
            { id: 'phantom', on: true, alias: '', vision: false }
        ]
    }
});

const PROVIDERS = {
    deepseek: { apiUrl: 'https://api.deepseek.com/v1/', apiKey: 'sk-deep' },
    'custom_dyn_2': { apiUrl: 'https://relay.example.com/api/v4', apiKey: 'sk-relay' }
};
const resolvers = {
    getProviderDisplayName: id => ({ deepseek: 'DeepSeek', 'custom_dyn_2': '中转站' }[id] || id),
    describeProvider: id => PROVIDERS[id] || null
};

test('buildWorkshopPool: one row per enabled entry, each with its own provider endpoint', () => {
    const pool = buildWorkshopPool(settings(), resolvers);
    assert.deepEqual(pool, [
        {
            id: 'deepseek-chat',
            label: 'deepseek-chat',
            providerId: 'deepseek',
            providerName: 'DeepSeek',
            apiUrl: 'https://api.deepseek.com/v1',
            apiKey: 'sk-deep',
            chat: true
        },
        {
            id: 'deepseek-reasoner',
            label: '推理',
            providerId: 'deepseek',
            providerName: 'DeepSeek',
            apiUrl: 'https://api.deepseek.com/v1',
            apiKey: 'sk-deep',
            chat: false
        },
        {
            id: 'gpt-4o',
            label: 'gpt-4o',
            providerId: 'custom_dyn_2',
            providerName: '中转站',
            apiUrl: 'https://relay.example.com/api/v4',
            apiKey: 'sk-relay',
            chat: false
        }
    ], 'pool order, aliases as labels, disabled entries and unknown providers left out, trailing slashes off');
});

test('buildWorkshopPool: the chat flag follows the (provider, model) pair, not the model name', () => {
    // Both providers list gpt-4o; only the pair the chat binding names is the
    // chat model.
    const base = settings();
    const shared = {
        ...base,
        model: 'gpt-4o',
        modelPool: { ...base.modelPool, deepseek: [...base.modelPool.deepseek, { id: 'gpt-4o', on: true, alias: '', vision: false }] }
    };
    const chatProviders = pool => pool.filter(row => row.chat).map(row => row.providerId);
    assert.deepEqual(chatProviders(buildWorkshopPool({ ...shared, chatProviderId: 'custom_dyn_2' }, resolvers)), ['custom_dyn_2']);
    assert.deepEqual(chatProviders(buildWorkshopPool({ ...shared, chatProviderId: 'deepseek' }, resolvers)), ['deepseek']);
    // Bound to a provider that does not hold the model: no row is the chat
    // model, and the page falls back to the first row.
    assert.deepEqual(chatProviders(buildWorkshopPool({ ...shared, chatProviderId: 'zhipu' }, resolvers)), []);
});

test('buildWorkshopPool: pre-pool data with no chatProviderId binds the chat model to the browsed provider', () => {
    const pool = buildWorkshopPool({ ...settings(), chatProviderId: '' }, resolvers);
    // apiProviderId is zhipu, which holds none of these entries.
    assert.deepEqual(pool.filter(row => row.chat), []);
    const bound = buildWorkshopPool({ ...settings(), chatProviderId: '', apiProviderId: 'deepseek' }, resolvers);
    assert.deepEqual(bound.filter(row => row.chat).map(row => row.id), ['deepseek-chat']);
});

test('buildWorkshopPool: an empty or missing pool yields an empty list', () => {
    assert.deepEqual(buildWorkshopPool({ apiProviderId: 'deepseek', chatProviderId: '', model: '' }, resolvers), []);
    assert.deepEqual(buildWorkshopPool({ apiProviderId: 'deepseek', modelPool: {}, model: 'deepseek-chat' }, resolvers), []);
    // Nothing throws on a malformed pool.
    assert.deepEqual(buildWorkshopPool({ apiProviderId: 'deepseek', modelPool: [], model: 'x' }, resolvers), []);
});

test('buildWorkshopPool: a provider without a key is still listed (the page says so on request)', () => {
    const pool = buildWorkshopPool(settings(), {
        ...resolvers,
        describeProvider: id => (id === 'deepseek' ? { apiUrl: 'https://api.deepseek.com/v1', apiKey: '' } : null)
    });
    assert.equal(pool.length, 2);
    assert.ok(pool.every(row => row.apiKey === '' && row.apiUrl === 'https://api.deepseek.com/v1'));
});

// ---------------------------------------------------------------- wiring
test('the host sends the resolved pool next to the settings on SYNC_SETTINGS', async () => {
    const app = await read('src/modules/app.mjs');
    assert.match(app, /import \{ buildWorkshopPool \} from '\.\/workshop-sync\.mjs';/);
    assert.match(app, /syncApiKeyInput, pasteApiKeyFromClipboard, normalizeApiProviderSettings, getProviderDisplayName, describeProvider,/);
    assert.match(
        app,
        /type: 'SYNC_SETTINGS',\s+settings: JSON\.parse\(JSON\.stringify\(settings\)\),\s+(?:\/\/[^\n]*\n\s+)*modelPool: buildWorkshopPool\(settings, \{ getProviderDisplayName, describeProvider \}\)/,
        'the sync message carries modelPool built from the live settings'
    );
});

test('useProviderConfig resolves a provider endpoint by id for the workshop sync', async () => {
    const source = await read('src/composables/useProviderConfig.mjs');
    assert.match(source, /const describeProvider = \(providerId\) => \{/);
    assert.match(source, /^\s+describeProvider,$/m, 'describeProvider joins the composable return');
});

// ---------------------------------------------------------------- the page
test('the workshop page reads the pool from the message and no longer the retired slot fields', async () => {
    const page = await read('character/index.html');
    assert.doesNotMatch(page, /qualityModel|balancedModel|fastModel|customModels|activeModelType|setActiveModel/,
        'the three-slot picker is gone');
    assert.doesNotMatch(page, /mainSettings\.apiUrl|mainSettings\.apiKey/,
        'the request config no longer follows the browsed provider');
    assert.match(page, /modelPool\.value = normalizePool\(event\.data\.modelPool\);/);
    assert.match(page, /applyPoolModel\(pickPoolModel\(modelPool\.value, activePoolModel\.value\)\);/,
        'the choice survives a re-sync while the entry is still listed, else the chat model');
    assert.match(page, /<li v-for="model in modelPool" :key="`\$\{model\.providerId\}\/\$\{model\.id\}`">/, 'one row per pool entry');
    assert.match(page, /activePoolModel \? activePoolModel\.label : '未设置模型'/, 'the summary shows the model in use');
    assert.match(page, /v-if="!modelPool\.length"/, 'an empty pool explains itself instead of listing "未设置" rows');
});

test('the workshop page picks the chat model first and normalizes what it is handed', async () => {
    const page = await read('character/index.html');
    // The three helpers are plain functions between two anchors; run them as
    // a unit so the pick rule is behaviour-tested, not just text-matched.
    const start = page.indexOf('const samePoolModel = ');
    const end = page.indexOf('const applyPoolModel = ');
    assert.ok(start !== -1 && end !== -1 && start < end, 'the helper block is where the test expects it');
    const helpers = new Function(`${page.slice(start, end)}\nreturn { samePoolModel, normalizePool, pickPoolModel };`)();

    const synced = [
        { id: 'a', providerId: 'p1', label: 'A', providerName: 'One', apiUrl: 'https://one/v1', apiKey: 'k1', chat: false },
        { id: 'b', providerId: 'p2', label: 'B', providerName: 'Two', apiUrl: 'https://two/v1', apiKey: 'k2', chat: true },
        { id: 'c', providerId: 'p1', label: 'C', providerName: 'One', apiUrl: 'https://one/v1', apiKey: 'k1', chat: false }
    ];
    assert.equal(helpers.pickPoolModel(synced, null).id, 'b', 'opens on the chat model');
    assert.equal(helpers.pickPoolModel(synced, { providerId: 'p1', id: 'c' }).id, 'c', 'keeps a choice that is still listed');
    assert.equal(helpers.pickPoolModel(synced, { providerId: 'p1', id: 'gone' }).id, 'b', 'a vanished choice falls back to the chat model');
    assert.equal(helpers.pickPoolModel([synced[0]], null).id, 'a', 'no chat model: the first row');
    assert.equal(helpers.pickPoolModel([], null), null, 'an empty pool picks nothing');
    // Same model id under another provider is a different row.
    assert.equal(helpers.samePoolModel({ providerId: 'p1', id: 'a' }, { providerId: 'p2', id: 'a' }), false);
    assert.equal(helpers.samePoolModel(null, { providerId: 'p2', id: 'a' }), false);

    assert.deepEqual(helpers.normalizePool([
        { id: 'x', providerId: 'p', chat: 'yes' },
        { id: '', providerId: 'p' },
        { id: 'y' },
        null,
        'junk'
    ]), [
        { id: 'x', providerId: 'p', label: 'x', providerName: '', apiUrl: '', apiKey: '', chat: false }
    ], 'rows are reshaped to known string fields; rows without id or provider are dropped');
    assert.deepEqual(helpers.normalizePool(undefined), []);
    assert.deepEqual(helpers.normalizePool({ id: 'x' }), []);
});

test('the workshop request names the pool first and keeps versioned base URLs', async () => {
    const page = await read('character/index.html');
    const guards = page.match(/const requestWorkshopCompletion = [^\n]*\n((?:\s+if \([^\n]*\n){3})/);
    assert.ok(guards, 'the three request guards sit together');
    assert.match(guards[0], /api\.model[\s\S]*模型池是空的，请先在主界面「API 连接与服务」里添加模型[\s\S]*api\.url[\s\S]*api\.key/,
        'an empty pool is reported before the endpoint checks');
    assert.match(page, /return \/\\\/v\\d\+\$\/i\.test\(baseUrl\) \? baseUrl : `\$\{baseUrl\}\/v1`;/,
        'a base URL ending in /v4 is not appended with /v1 (same rule as the host)');
});
