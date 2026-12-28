// Capacity era (plan 上下文容量与软阈值方案 v2): model-window inference and
// the probe cache.
//
// Locks the field-name tables (against the four payload shapes seen in the
// wild), the cache sweep overwrite-on-refetch behavior, the raw-window
// resolver, and the wiring: the fetch site records windows into
// settings.modelContextWindows and the settings getter resolves the
// capacity through context-capacity (manual > sanitized probe > default).
// The old budget derivation (deriveContextBudget / deriveWorldInfoBudget,
// 8K–64K clamp) is gone — pure capacity math lives in
// tests/context-capacity.test.mjs.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
    inferContextWindow,
    inferMaxOutputTokens,
    modelWindowCacheKey,
    extractWindowRecord,
    recordModelWindows,
    resolveAutoContextBudget
} from '../src/modules/model-context-window.mjs';

test('inferContextWindow reads the four known payload shapes', () => {
    // DeepSeek (observed on-device 2026-12-16)
    assert.equal(inferContextWindow({ id: 'deepseek-flash', context_window: 1048576, max_output_tokens: 393216 }), 1048576);
    // OpenRouter style
    assert.equal(inferContextWindow({ context_length: 131072 }), 131072);
    // gateway styles
    assert.equal(inferContextWindow({ max_context_tokens: 200000 }), 200000);
    assert.equal(inferContextWindow({ max_input_tokens: 128000 }), 128000);
    // first positive field wins in table order
    assert.equal(inferContextWindow({ context_window: 999, context_length: 5 }), 999);
    // nothing usable → null (no throw)
    assert.equal(inferContextWindow({}), null);
    assert.equal(inferContextWindow({ context_window: -1 }), null);
    assert.equal(inferContextWindow({ context_window: 'abc' }), null);
    assert.equal(inferContextWindow(null), null);
    assert.equal(inferContextWindow(undefined), null);
});

test('inferMaxOutputTokens reads output-cap fields only (max_tokens ignored as ambiguous)', () => {
    assert.equal(inferMaxOutputTokens({ max_output_tokens: 393216 }), 393216);
    assert.equal(inferMaxOutputTokens({ max_completion_tokens: 8192 }), 8192);
    assert.equal(inferMaxOutputTokens({ max_tokens: 100000 }), null, 'max_tokens alone must not be trusted');
    assert.equal(inferMaxOutputTokens({}), null);
    assert.equal(inferMaxOutputTokens(null), null);
});

test('cache: keys, record extraction and the sweep overwrite on re-fetch', () => {
    assert.equal(modelWindowCacheKey('custom', 'deepseek-flash'), 'custom|deepseek-flash');
    assert.deepEqual(
        extractWindowRecord({ context_window: 1048576, max_output_tokens: 393216 }),
        { contextWindow: 1048576, maxOutputTokens: 393216 }
    );
    // a max-output-only entry is not recorded (nothing to derive from)
    assert.equal(extractWindowRecord({ max_output_tokens: 8192 }), null);

    const cache = {};
    const written = recordModelWindows(cache, 'custom', [
        { id: 'model-a', context_window: 32768 },
        { id: 'model-b' },                    // skipped: no window field
        { id: '', context_window: 1 },        // skipped: no id
        { id: 'model-c', context_length: 64000 }
    ]);
    assert.equal(written, 2);
    assert.deepEqual(cache['custom|model-a'], { contextWindow: 32768, maxOutputTokens: null });
    assert.deepEqual(cache['custom|model-c'], { contextWindow: 64000, maxOutputTokens: null });

    // re-fetch overwrites
    recordModelWindows(cache, 'custom', [{ id: 'model-a', context_window: 65536 }]);
    assert.equal(cache['custom|model-a'].contextWindow, 65536);
});

test('resolveAutoContextBudget: hit returns the raw reported window, miss returns 0', () => {
    // Capacity era: no clamping here — the sanity check lives in
    // context-capacity (PROBE_SANITY_MAX), this resolver reports what the
    // provider said so callers can distinguish raw probe vs default.
    const cache = { 'custom|deepseek-flash': { contextWindow: 1048576, maxOutputTokens: 393216 } };
    assert.equal(resolveAutoContextBudget(cache, 'custom', 'deepseek-flash'), 1048576);
    assert.equal(resolveAutoContextBudget(cache, 'other', 'deepseek-flash'), 0);
    assert.equal(resolveAutoContextBudget(cache, 'custom', 'unknown'), 0);
    assert.equal(resolveAutoContextBudget(null, 'custom', 'm'), 0);
    assert.equal(resolveAutoContextBudget(undefined, 'custom', 'm'), 0);
    // garbage window values report 0, not a partial number
    assert.equal(resolveAutoContextBudget({ 'custom|x': { contextWindow: 'abc' } }, 'custom', 'x'), 0);
    assert.equal(resolveAutoContextBudget({ 'custom|x': { contextWindow: -5 } }, 'custom', 'x'), 0);
});

test('wiring: the fetch site sweeps windows into the settings cache', async () => {
    // The fetch site moved to useModelSelection (arch slimming C6).
    const modelSelection = await readFile(new URL('../src/composables/useModelSelection.mjs', import.meta.url), 'utf8');
    assert.match(modelSelection, /import \{ recordModelWindows \} from '\.\.\/modules\/model-context-window\.mjs';/);
    assert.match(modelSelection, /recordModelWindows\(settings\.modelContextWindows, resolvedId, data\.data \|\| \[\]\)/);
});

test('settings wiring: the capacity getter reads overrides + windows; legacy budget fields are gone', async () => {
    const state = await readFile(new URL('../src/composables/useSettingsState.mjs', import.meta.url), 'utf8');
    // The capacity getter resolves through the pure module with the chat
    // provider fallback (chatProviderId || apiProviderId).
    assert.match(state, /resolveContextCapacity\(\{/);
    assert.match(state, /settings\.chatProviderId \|\| settings\.apiProviderId/);
    // defaults carry the override table + probe cache, not the old sliders
    assert.match(state, /modelContextCapacityOverrides: \{\}/);
    assert.match(state, /modelContextWindows: \{\}/);
    assert.ok(!state.includes('contextTokenBudget:'), 'the stored legacy default must not come back');
    assert.ok(!state.includes('getWorldInfoTokenBudget'), 'the WI budget getter is retired');
});

test('panels: the budget sliders are gone from both panels', async () => {
    const memoryPanel = await readFile(new URL('../src/components/views/MemoryPanel.vue', import.meta.url), 'utf8');
    const worldInfoPanel = await readFile(new URL('../src/components/views/WorldInfoPanel.vue', import.meta.url), 'utf8');
    assert.ok(!memoryPanel.includes('contextBudgetSlider'), 'MemoryPanel budget slider removed');
    assert.ok(!memoryPanel.includes('上下文 Token 预算'), 'MemoryPanel budget row removed');
    assert.ok(!worldInfoPanel.includes('worldInfoBudgetSlider'), 'WorldInfoPanel budget slider removed');
    assert.ok(!worldInfoPanel.includes('世界书 Token 预算'), 'WorldInfoPanel budget row removed');
});
