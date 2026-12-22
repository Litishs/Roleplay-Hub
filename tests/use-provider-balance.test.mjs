// Behavior tests for useProviderBalance (arch slimming C4).
//
// The composable owns balance I/O, caching and the send-time guard; the pure
// half under test lives in provider-balance.mjs and is imported for real.
// Dependencies: a plain settings object, a REAL useApiConfig (it only needs
// Vue), a controllable showVueConfirmModal, recording/throwable storage
// helpers and a replaceable globalThis.fetch / console.error (restored in
// t.after).
//
// Persistence inside the composable is fire-and-forget
// (saveProviderBalancesNow().catch(...) without await), so assertions about
// storage must flush the microtask queue first (flush()).
import assert from 'node:assert/strict';
import test from 'node:test';
import { useProviderBalance } from '../src/composables/useProviderBalance.mjs';
import { useApiConfig } from '../src/composables/useApiConfig.mjs';
import { BALANCE_STALE_MS } from '../src/modules/provider-balance.mjs';

const DEEPSEEK_URL = 'https://api.deepseek.com/v1';
const flush = () => new Promise((resolve) => setTimeout(resolve, 10));

const deepseekOk = async () => ({
    ok: true, status: 200, json: async () => ({ is_available: true, balance_infos: [{ currency: 'CNY', total_balance: '12.5' }] })
});
const httpError = (status) => async () => ({ ok: false, status, json: async () => ({}) });

/** Build the composable with recording fakes. Returns everything a test needs. */
function build({
    settingsOverrides = {}, confirmAnswer = true, dbValue = null,
    fetchImpl = null, setStoredValueImpl = null, getStoredValueImpl = null
} = {}) {
    const settings = {
        apiProviderKeys: {},
        providerBalanceQueryEnabled: true,
        balanceGuardMode: 'off',
        balanceWarnBelow: 10,
        balanceBlockBelow: 2,
        ...settingsOverrides
    };
    const apiConfigState = useApiConfig(settings);
    const confirmCalls = [];
    let confirmResult = confirmAnswer;
    const uiState = {
        showVueConfirmModal: async (title, message, labels) => {
            confirmCalls.push({ title, message, labels });
            return confirmResult;
        }
    };
    const toasts = [];
    const showToast = (message, type) => toasts.push({ message, type });
    const saved = [];
    const setStoredValue = setStoredValueImpl || (async (name, value, options) => saved.push({ name, value, options }));
    const getStoredValue = getStoredValueImpl || (async () => undefined);
    let db = dbValue;
    const initDBCalls = [];
    const initDB = async () => { initDBCalls.push(1); db = {}; };
    const fetchCalls = [];
    const originalFetch = globalThis.fetch;
    // The wrapper records every call and then delegates (the default delegate
    // throws so a test without a fixture fails loudly instead of hanging).
    globalThis.fetch = async (url, init) => {
        fetchCalls.push({ url: String(url), init });
        if (!fetchImpl) throw new Error('no fetch fixture for this test');
        return fetchImpl(url, init);
    };
    const originalConsoleError = console.error;
    const consoleErrors = [];
    console.error = (...args) => consoleErrors.push(args.map(a => String(a?.message || a)).join(' '));

    const api = useProviderBalance({
        settings, apiConfigState, uiState, showToast,
        getProviderDisplayName: (id) => ({ deepseek: 'DeepSeek', sta1n: 'STA1N API' }[id] || String(id)),
        getDb: () => db, initDB, setStoredValue, getStoredValue
    });
    return {
        api, settings, apiConfigState, confirmCalls, toasts, saved,
        initDBCalls, fetchCalls, consoleErrors,
        setConfirmAnswer(value) { confirmResult = value; },
        restore() { globalThis.fetch = originalFetch; console.error = originalConsoleError; }
    };
}

// ---------------------------------------------------------------- save/queue
test('saveProviderBalancesNow snapshots at call time and persists through initDB', async () => {
    const t = build();
    try {
        t.apiConfigState.providerBalances.deepseek = { status: 'ok', amount: 3 };
        const queued = t.api.saveProviderBalancesNow();
        // Mutations after the call must not leak into the snapshot.
        t.apiConfigState.providerBalances.deepseek.amount = 999;
        await queued;
        assert.equal(t.initDBCalls.length, 1, 'the null db triggers initDB');
        assert.equal(t.saved.length, 1);
        assert.equal(t.saved[0].name, 'provider_balances');
        assert.deepEqual(t.saved[0].options, { clone: false });
        assert.equal(t.saved[0].value.deepseek.amount, 3, 'snapshot taken at call time');
    } finally { t.restore(); }
});

test('the save queue serializes and a failed task does not block the next one', async () => {
    const attempts = [];
    const t = build({
        dbValue: {},
        setStoredValueImpl: async (name, value) => {
            attempts.push(value);
            if (attempts.length === 1) throw new Error('disk full');
        }
    });
    try {
        t.apiConfigState.providerBalances.a = { status: 'ok', amount: 1 };
        await assert.rejects(t.api.saveProviderBalancesNow(), /disk full/, 'the failing save rejects its caller');
        t.apiConfigState.providerBalances.b = { status: 'ok', amount: 2 };
        await t.api.saveProviderBalancesNow();
        assert.equal(attempts.length, 2, 'the next save still ran');
        assert.equal(attempts[1].b.amount, 2);
    } finally { t.restore(); }
});

// ------------------------------------------------------- getProviderConnection
test('getProviderConnection resolves catalogue, custom and cached endpoints', () => {
    const t = build({
        settingsOverrides: {
            apiProviderKeys: { deepseek: 'sk-ds', custom_dyn_1: 'sk-cx', ghost: 'sk-gh' },
            customApiProviders: [{ id: 'custom_dyn_1', name: '自定义2', apiUrl: DEEPSEEK_URL }]
        }
    });
    try {
        t.apiConfigState.providerBalances.ghost = { apiUrl: 'https://cached.example.com/v1' };
        assert.equal(t.api.getProviderConnection(''), null);
        const builtin = t.api.getProviderConnection('deepseek');
        assert.deepEqual(builtin, { providerId: 'deepseek', apiUrl: DEEPSEEK_URL, apiKey: 'sk-ds' });
        const custom = t.api.getProviderConnection('custom_dyn_1');
        assert.equal(custom.apiUrl, DEEPSEEK_URL, 'custom entries carry their own URL');
        assert.equal(custom.apiKey, 'sk-cx');
        const gap = t.api.getProviderConnection('ghost');
        assert.equal(gap.apiUrl, 'https://cached.example.com/v1', 'a catalogue gap falls back to the cached apiUrl');
        assert.equal(gap.apiKey, 'sk-gh');
    } finally { t.restore(); }
});

// ------------------------------------------------------------ fetchProviderBalance
test('fetchProviderBalance records unsupported hosts without any request', async () => {
    const t = build();
    try {
        // A cached id the catalogue never lists, pointing at an unknown host.
        t.apiConfigState.providerBalances.ghost = { apiUrl: 'https://cached.example.com/v1' };
        const entry = await t.api.fetchProviderBalance('ghost');
        assert.equal(entry.status, 'unsupported');
        assert.equal(entry.label, 'ghost', 'the label comes from getProviderDisplayName');
        assert.equal(t.fetchCalls.length, 0, 'no request for an unknown host');
        assert.equal(t.apiConfigState.providerBalances.ghost.status, 'unsupported');
        assert.ok(Number.isFinite(entry.fetchedAt));
    } finally { t.restore(); }
});

test('fetchProviderBalance reports no-key without requesting', async () => {
    const t = build();
    try {
        const entry = await t.api.fetchProviderBalance('sta1n');
        assert.equal(entry.status, 'no-key');
        assert.equal(entry.currency, 'USD', 'the profile currency rides along');
        assert.equal(entry.label, 'STA1N');
        assert.equal(t.fetchCalls.length, 0);
    } finally { t.restore(); }
});

test('fetchProviderBalance succeeds, caches the reading and persists it', async () => {
    const t = build({
        settingsOverrides: { apiProviderKeys: { deepseek: 'sk-real' } },
        fetchImpl: deepseekOk
    });
    try {
        const entry = await t.api.fetchProviderBalance('deepseek');
        assert.equal(entry.status, 'ok');
        assert.equal(entry.amount, 12.5);
        assert.equal(entry.currency, 'CNY');
        assert.equal(entry.label, 'DeepSeek', 'the profile label rides in the cache');
        assert.equal(entry.apiUrl, DEEPSEEK_URL, 'apiUrl is kept for catalogue gaps');
        assert.equal(t.fetchCalls.length, 1);
        assert.equal(t.fetchCalls[0].url, 'https://api.deepseek.com/user/balance',
            'DeepSeek account routes sit on the bare host, not under /v1');
        assert.equal(t.fetchCalls[0].init.headers.Authorization, 'Bearer sk-real');
        assert.ok(t.fetchCalls[0].init.signal instanceof AbortSignal, 'the 15s timeout signal reaches fetch');
        assert.ok(Number.isFinite(entry.fetchedAt));
        await flush();
        assert.equal(t.saved.length, 1, 'a successful fetch is persisted');
        assert.equal(t.saved[0].value.deepseek.amount, 12.5);
        assert.equal(t.initDBCalls.length, 1);
    } finally { t.restore(); }
});

test('a repeated fetch is single-flight per provider', async () => {
    const t = build({
        settingsOverrides: { apiProviderKeys: { deepseek: 'sk-real' } },
        fetchImpl: deepseekOk
    });
    try {
        const [a, b] = await Promise.all([
            t.api.fetchProviderBalance('deepseek'),
            t.api.fetchProviderBalance('deepseek')
        ]);
        assert.equal(a, b, 'the second caller rides the in-flight promise');
        assert.equal(t.fetchCalls.length, 1);
        assert.equal(t.apiConfigState.providerBalances.deepseek.amount, 12.5);
    } finally { t.restore(); }
});

test('a failed refresh keeps the previous reading and can toast', async () => {
    const t = build({
        settingsOverrides: { apiProviderKeys: { deepseek: 'sk-real' } },
        fetchImpl: httpError(503)
    });
    try {
        const before = Date.now();
        t.apiConfigState.providerBalances.deepseek = { status: 'ok', currency: 'CNY', amount: 5, fetchedAt: before };
        const entry = await t.api.fetchProviderBalance('deepseek', { silent: false });
        assert.equal(entry.status, 'error');
        assert.equal(entry.amount, 5, 'the previous amount survives');
        assert.equal(entry.currency, 'CNY');
        assert.equal(entry.fetchedAt, before, 'fetchedAt is kept so the row can say "last known"');
        assert.ok(entry.failedAt >= before);
        assert.equal(entry.error, 'HTTP 503');
        assert.deepEqual(t.toasts, [{ message: '余额查询失败：HTTP 503', type: 'error' }]);
        await flush();
        assert.equal(t.saved.length, 1, 'the failure is persisted too');
    } finally { t.restore(); }
});

test('a failure on a bare previous entry falls back to profile currency and fetchedAt 0', async () => {
    const t = build({
        settingsOverrides: { apiProviderKeys: { deepseek: 'sk-real' } },
        fetchImpl: httpError(500)
    });
    try {
        t.apiConfigState.providerBalances.deepseek = { status: 'ok', amount: 5 };
        const entry = await t.api.fetchProviderBalance('deepseek');
        assert.equal(entry.status, 'error');
        assert.equal(entry.currency, 'CNY', 'the profile currency fills in');
        assert.equal(entry.fetchedAt, 0, 'no previous reading means fetchedAt 0');
    } finally { t.restore(); }
});

test('a rejected request keeps its raw reason; a reason-less one reads 网络不可用', async () => {
    const t = build({
        settingsOverrides: { apiProviderKeys: { deepseek: 'sk-real' } },
        fetchImpl: async () => { throw 'boom'; }
    });
    try {
        const entry = await t.api.fetchProviderBalance('deepseek');
        assert.equal(entry.error, 'boom', 'the raw rejection reason is recorded');
    } finally { t.restore(); }

    const t2 = build({
        settingsOverrides: { apiProviderKeys: { deepseek: 'sk-real' } },
        fetchImpl: async () => { throw undefined; }
    });
    try {
        const entry = await t2.api.fetchProviderBalance('deepseek', { silent: false });
        assert.equal(entry.status, 'error');
        assert.deepEqual(t2.toasts, [{ message: '余额查询失败：网络不可用', type: 'error' }]);
    } finally { t2.restore(); }
});

test('a silent failure does not toast; a save failure only logs', async () => {
    const t = build({
        settingsOverrides: { apiProviderKeys: { deepseek: 'sk-real' } },
        fetchImpl: httpError(500),
        setStoredValueImpl: async () => { throw new Error('disk full'); }
    });
    try {
        const entry = await t.api.fetchProviderBalance('deepseek');
        assert.equal(entry.status, 'error');
        assert.equal(t.toasts.length, 0, 'silent failures keep the toast quiet');
        await flush();
        assert.deepEqual(t.consoleErrors, ['Balance save failed: disk full'],
            'a save failure is logged with its cause, never thrown into the send path');
    } finally { t.restore(); }
});

// ------------------------------------------------- getBalanceQueryableProviderIds
test('the refresh sweep is the keyed union of catalogue, custom and cached ids', () => {
    const t = build({
        settingsOverrides: {
            apiProviderKeys: { deepseek: 'sk-1', custom_dyn_1: 'sk-2', moonshot_extra: 'sk-3' },
            customApiProviders: [{ id: 'custom_dyn_1', name: '自定义2', apiUrl: DEEPSEEK_URL }]
        }
    });
    try {
        t.apiConfigState.providerBalances.moonshot_extra = { status: 'ok' };
        t.apiConfigState.providerBalances.keyless_cached = { status: 'ok' };
        const ids = t.api.getBalanceQueryableProviderIds();
        assert.ok(ids.includes('deepseek'));
        assert.ok(ids.includes('custom_dyn_1'));
        assert.ok(ids.includes('moonshot_extra'), 'cached ids survive a catalogue gap');
        assert.ok(!ids.includes('keyless_cached'), 'cached ids without a key are skipped');
        assert.ok(!ids.includes('zhipu'), 'catalogue entries without a key are skipped');
    } finally { t.restore(); }
});

// ------------------------------------------------------- refreshAllProviderBalances
test('refreshAllProviderBalances explains itself when switched off', async () => {
    const t = build({ settingsOverrides: { providerBalanceQueryEnabled: false } });
    try {
        await t.api.refreshAllProviderBalances({ silent: false });
        assert.deepEqual(t.toasts, [{ message: '已在设置中关闭余额查询', type: 'info' }]);
        await t.api.refreshAllProviderBalances({ silent: true });
        assert.equal(t.toasts.length, 1, 'the silent flag suppresses the toast');
        assert.equal(t.apiConfigState.balancesLoading.value, false);
    } finally { t.restore(); }
});

test('refreshAllProviderBalances toggles balancesLoading around the sweep', async () => {
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    const t = build({
        settingsOverrides: { apiProviderKeys: { deepseek: 'sk-real' } },
        fetchImpl: async () => gate.then(() => deepseekOk())
    });
    try {
        assert.equal(t.apiConfigState.balancesLoading.value, false);
        const sweep = t.api.refreshAllProviderBalances({ silent: true });
        await flush();
        assert.equal(t.apiConfigState.balancesLoading.value, true, 'the flag is set while requests are in flight');
        assert.equal(t.fetchCalls.length, 1);
        release();
        await sweep;
        assert.equal(t.apiConfigState.balancesLoading.value, false, 'reset in finally');
    } finally { t.restore(); }
});

// ------------------------------------------------------- getProviderBalanceGuard
test('getProviderBalanceGuard refuses to act on missing, non-ok, unlimited or stale entries', () => {
    const t = build({ settingsOverrides: { balanceGuardMode: 'block', balanceWarnBelow: 10, balanceBlockBelow: 2 } });
    try {
        const now = Date.now();
        assert.equal(t.api.getProviderBalanceGuard('ghost').state, 'unknown');
        t.apiConfigState.providerBalances.deepseek = { status: 'error', amount: 1, fetchedAt: now };
        assert.equal(t.api.getProviderBalanceGuard('deepseek').state, 'unknown');
        t.apiConfigState.providerBalances.deepseek = { status: 'ok', unlimited: true, amount: null, fetchedAt: now };
        assert.equal(t.api.getProviderBalanceGuard('deepseek').state, 'unknown');
        t.apiConfigState.providerBalances.deepseek = { status: 'ok', amount: 1, fetchedAt: now - BALANCE_STALE_MS - 1000 };
        assert.equal(t.api.getProviderBalanceGuard('deepseek').state, 'unknown', 'stale readings never produce a verdict');
        // mode off short-circuits even a healthy entry, but the thresholds ride along.
        t.settings.balanceGuardMode = 'off';
        t.apiConfigState.providerBalances.deepseek = { status: 'ok', amount: 1, fetchedAt: now };
        const off = t.api.getProviderBalanceGuard('deepseek');
        assert.equal(off.state, 'off');
        assert.equal(off.mode, 'off');
        assert.equal(off.warnBelow, 10);
        assert.equal(off.blockBelow, 2);
        const offMissing = t.api.getProviderBalanceGuard('ghost');
        assert.equal(offMissing.state, 'off', 'mode off short-circuits a missing entry too');
        assert.equal(offMissing.entry, null, 'a missing entry is exposed as null, not undefined');
    } finally { t.restore(); }
});

test('getProviderBalanceGuard evaluates a healthy entry through the pure verdict', () => {
    const t = build({ settingsOverrides: { balanceGuardMode: 'block', balanceWarnBelow: 10, balanceBlockBelow: 2 } });
    try {
        const cache = t.apiConfigState.providerBalances;
        cache.deepseek = { status: 'ok', amount: 0.5, currency: 'CNY', fetchedAt: Date.now() };
        const guard = t.api.getProviderBalanceGuard('deepseek');
        assert.equal(guard.state, 'blocked');
        assert.equal(guard.threshold, 2);
        assert.equal(guard.entry.amount, 0.5);
        cache.deepseek.amount = 5;
        assert.equal(t.api.getProviderBalanceGuard('deepseek').state, 'warn');
        cache.deepseek.amount = 50;
        assert.equal(t.api.getProviderBalanceGuard('deepseek').state, 'ok');
    } finally { t.restore(); }
});

// ------------------------------------------------------- confirmBalanceAllowsRequest
test('a blocked send asks once: cancelling refuses, confirming proceeds', async () => {
    const t = build({
        settingsOverrides: { balanceGuardMode: 'block', balanceWarnBelow: 10, balanceBlockBelow: 2 },
        confirmAnswer: false
    });
    try {
        t.apiConfigState.providerBalances.deepseek = { status: 'ok', amount: 0.5, currency: 'CNY', fetchedAt: Date.now() };
        const allowed = await t.api.confirmBalanceAllowsRequest('deepseek', '聊天供应商');
        assert.equal(allowed, false);
        assert.equal(t.confirmCalls.length, 1);
        assert.equal(t.confirmCalls[0].title, '余额低于阈值');
        assert.ok(t.confirmCalls[0].message.includes('聊天供应商余额'));
        assert.deepEqual(t.confirmCalls[0].labels, { confirmLabel: '继续请求', cancelLabel: '取消' });
        assert.deepEqual(t.toasts, [{ message: '已取消请求：余额低于阈值', type: 'info' }]);
        // Confirming instead:
        t.toasts.length = 0;
        t.setConfirmAnswer(true);
        const proceed = await t.api.confirmBalanceAllowsRequest('deepseek', '聊天供应商');
        assert.equal(proceed, true);
        assert.equal(t.confirmCalls.length, 2, 'the block branch always asks once');
    } finally { t.restore(); }
});

test('the confirm toast falls back to the 当前供应商 label', async () => {
    const t = build({ settingsOverrides: { balanceGuardMode: 'warn', balanceWarnBelow: 10, balanceBlockBelow: 2 } });
    try {
        t.apiConfigState.providerBalances.deepseek = { status: 'ok', amount: 5, currency: 'CNY', fetchedAt: Date.now() };
        await t.api.confirmBalanceAllowsRequest('deepseek');
        assert.deepEqual(t.toasts, [{ message: '当前供应商余额偏低：¥5.00', type: 'warning' }]);
    } finally { t.restore(); }
});

test('a warn-level balance only toasts and a healthy one is silent', async () => {
    const t = build({ settingsOverrides: { balanceGuardMode: 'warn', balanceWarnBelow: 10, balanceBlockBelow: 2 } });
    try {
        t.apiConfigState.providerBalances.deepseek = { status: 'ok', amount: 5, currency: 'CNY', fetchedAt: Date.now() };
        assert.equal(await t.api.confirmBalanceAllowsRequest('deepseek', '聊天供应商'), true);
        assert.deepEqual(t.toasts, [{ message: '聊天供应商余额偏低：¥5.00', type: 'warning' }]);
        t.toasts.length = 0;
        t.apiConfigState.providerBalances.deepseek.amount = 50;
        assert.equal(await t.api.confirmBalanceAllowsRequest('deepseek', '聊天供应商'), true);
        assert.equal(t.toasts.length, 0, 'a healthy balance stays quiet');
        assert.equal(t.confirmCalls.length, 0, 'warn never opens the modal');
    } finally { t.restore(); }
});

// ------------------------------------------------------------------ loadProviderBalances
test('loadProviderBalances restores object entries and skips the rest', async () => {
    const payload = {
        deepseek: { status: 'ok', amount: 9, fetchedAt: 1 },
        junk: 'not-an-object',
        nullish: null
    };
    const t = build({ getStoredValueImpl: async () => payload });
    try {
        await t.api.loadProviderBalances();
        assert.equal(t.apiConfigState.providerBalances.deepseek.amount, 9);
        assert.equal(t.apiConfigState.providerBalances.junk, undefined, 'non-object entries are skipped');
        assert.equal(t.apiConfigState.providerBalances.nullish, undefined);
        assert.equal(t.consoleErrors.length, 0);
    } finally { t.restore(); }
});

test('a null payload returns early without touching storage errors', async () => {
    const t = build({ getStoredValueImpl: async () => null });
    try {
        t.apiConfigState.providerBalances.deepseek = { status: 'ok', amount: 9 };
        await t.api.loadProviderBalances();
        assert.equal(t.apiConfigState.providerBalances.deepseek.amount, 9, 'a null payload leaves the cache untouched');
        assert.equal(t.consoleErrors.length, 0, 'the guard returns before Object.keys sees null');
    } finally { t.restore(); }});

test('loadProviderBalances ignores a non-object payload and logs storage failures', async () => {
    const t = build({ getStoredValueImpl: async () => [1, 2] });
    try {
        t.apiConfigState.providerBalances.deepseek = { status: 'ok', amount: 9 };
        await t.api.loadProviderBalances();
        assert.equal(t.apiConfigState.providerBalances.deepseek.amount, 9, 'a non-object payload leaves the cache untouched');
        assert.equal(t.consoleErrors.length, 0);
    } finally { t.restore(); }

    const t2 = build({
        getStoredValueImpl: async () => { throw new Error('boom'); }
    });
    try {
        await t2.api.loadProviderBalances();
        assert.deepEqual(t2.consoleErrors, ['Balance load failed: boom']);
    } finally { t2.restore(); }
});
