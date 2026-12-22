// M5-D1 contract: model-window inference and the derived context budget.
//
// Locks the field-name tables (against the four payload shapes seen in the
// wild), the budget derivation clamp, the manual-override priority, and the
// wiring: the fetch site records windows into settings.modelContextWindows,
// and the budget getter resolves manual > inferred > stored.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
    CONTEXT_BUDGET_MAX,
    inferContextWindow,
    inferMaxOutputTokens,
    deriveContextBudget,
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

test('deriveContextBudget clamps the remainder into the app-wide range', () => {
    // DeepSeek-flash: 1048576 − 393216 − 2000 → far over the cap → 64000
    assert.equal(deriveContextBudget(1048576, 393216), CONTEXT_BUDGET_MAX);
    // mid-size model: 131072 − 8192 − 2000 = 120880 → capped
    assert.equal(deriveContextBudget(131072, 8192), CONTEXT_BUDGET_MAX);
    // small model: 32768 − 4096 − 2000 = 26672 (in range)
    assert.equal(deriveContextBudget(32768), 26672);
    // tiny window floors at the minimum
    assert.equal(deriveContextBudget(9000, 4096), 8000);
    // no window → null (caller falls back)
    assert.equal(deriveContextBudget(null), null);
    assert.equal(deriveContextBudget(undefined, undefined), null);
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

test('resolveAutoContextBudget: hit derives, miss returns 0', () => {
    const cache = { 'custom|deepseek-flash': { contextWindow: 1048576, maxOutputTokens: 393216 } };
    assert.equal(resolveAutoContextBudget(cache, 'custom', 'deepseek-flash'), CONTEXT_BUDGET_MAX);
    assert.equal(resolveAutoContextBudget(cache, 'other', 'deepseek-flash'), 0);
    assert.equal(resolveAutoContextBudget(cache, 'custom', 'unknown'), 0);
    assert.equal(resolveAutoContextBudget(null, 'custom', 'm'), 0);
    assert.equal(resolveAutoContextBudget(undefined, 'custom', 'm'), 0);
});

test('wiring: the fetch site sweeps windows into the settings cache', async () => {
    // The fetch site moved to useModelSelection (arch slimming C6).
    const modelSelection = await readFile(new URL('../src/composables/useModelSelection.mjs', import.meta.url), 'utf8');
    assert.match(modelSelection, /import \{ recordModelWindows \} from '\.\.\/modules\/model-context-window\.mjs';/);
    assert.match(modelSelection, /recordModelWindows\(settings\.modelContextWindows, resolvedId, data\.data \|\| \[\]\)/);
});

test('budget getter priority: manual slider > inference > stored value', async () => {
    // Text assertions on useSettingsState: the manual flag short-circuits
    // before the inference lookup, and a 0 derived value falls through to the
    // stored clamp (0 stays "unlimited" for providers without metadata).
    const state = await readFile(new URL('../src/composables/useSettingsState.mjs', import.meta.url), 'utf8');
    const getterAt = state.indexOf('const getContextTokenBudget');
    const manualAt = state.indexOf('contextTokenBudgetManual !== true', getterAt);
    const derivedAt = state.indexOf('resolveAutoContextBudget', getterAt);
    const storedAt = state.indexOf('const budget = Number(settings.contextTokenBudget);', getterAt);
    assert.ok(manualAt > -1 && derivedAt > manualAt && storedAt > derivedAt, 'manual → derived → stored order');

    assert.match(state, /const isContextBudgetAuto = \(\) =>/);
    // settings defaults carry the auto-mode fields
    assert.match(state, /contextTokenBudgetManual: false/);
    assert.match(state, /modelContextWindows: \{\}/);
});

test('panel: the budget row shows the effective value with the auto badge; slider tracks it', async () => {
    const panel = await readFile(new URL('../src/components/views/MemoryPanel.vue', import.meta.url), 'utf8');
    assert.match(panel, /contextBudgetIsAuto/);
    assert.match(panel, />自动</);
    assert.match(panel, /v-model\.number="contextBudgetSlider"/);
    assert.match(panel, /ctx\.markContextBudgetManual\(\)/);
    // 2026-12-17 device pass: appContext injects raw computed refs; without
    // toValue the slider get() reads Number(ref)=NaN → 0 and sits dead.
    assert.match(panel, /toValue\(ctx\?\.contextBudgetIsAuto\)/);
    assert.match(panel, /toValue\(ctx\?\.effectiveContextTokenBudget\)/);
});

// --- M5-C2: the world-info budget rides the same automation family ----------

test('deriveWorldInfoBudget: 15% share clamped into its own range; unlimited context yields null', async () => {
    const { deriveWorldInfoBudget, WORLD_INFO_BUDGET_MIN, WORLD_INFO_BUDGET_MAX } = await import('../src/modules/model-context-window.mjs');
    // 26000 (historical default) × 15% = 3900
    assert.equal(deriveWorldInfoBudget(26000), 3900);
    // below the floor clamps up
    assert.equal(deriveWorldInfoBudget(4000), WORLD_INFO_BUDGET_MIN);
    // above the cap clamps down (large windows cap the context budget at 64000)
    assert.equal(deriveWorldInfoBudget(CONTEXT_BUDGET_MAX), WORLD_INFO_BUDGET_MAX);
    // 0 = the unlimited sentinel → no auto value (caller falls through)
    assert.equal(deriveWorldInfoBudget(0), null);
    assert.equal(deriveWorldInfoBudget(undefined), null);
    assert.equal(deriveWorldInfoBudget('abc'), null);
});

test('WI budget getter priority: manual slider > auto derivation > stored value', async () => {
    const state = await readFile(new URL('../src/composables/useSettingsState.mjs', import.meta.url), 'utf8');
    const getterAt = state.indexOf('const getWorldInfoTokenBudget');
    const manualAt = state.indexOf('worldInfoTokenBudgetManual !== true', getterAt);
    const derivedAt = state.indexOf('deriveWorldInfoBudget', getterAt);
    const storedAt = state.indexOf('const value = Number(settings.worldInfoTokenBudget);', getterAt);
    assert.ok(manualAt > -1 && derivedAt > manualAt && storedAt > derivedAt, 'manual → derived → stored order');
    assert.match(state, /const isWorldInfoBudgetAuto = \(\) =>/);
    assert.match(state, /worldInfoTokenBudgetManual: false/);
    assert.match(state, /isWorldInfoBudgetAuto,/);
});

test('panel: the WI budget row shows the effective value with the auto badge; slider tracks it', async () => {
    const panel = await readFile(new URL('../src/components/views/WorldInfoPanel.vue', import.meta.url), 'utf8');
    assert.match(panel, /worldInfoBudgetIsAuto/);
    assert.match(panel, />自动</);
    assert.match(panel, /v-model\.number="worldInfoBudgetSlider"/);
    assert.match(panel, /ctx\.markWorldInfoBudgetManual\(\)/);
    // 2026-12-17 device pass: appContext injects raw computed refs; without
    // toValue the slider get() reads Number(ref)=NaN → 0 and sits dead.
    assert.match(panel, /toValue\(ctx\?\.worldInfoBudgetIsAuto\)/);
    assert.match(panel, /toValue\(ctx\?\.effectiveWorldInfoTokenBudget\)/);
    const app = await readFile(new URL('../src/modules/app.mjs', import.meta.url), 'utf8');
    assert.match(app, /effectiveWorldInfoTokenBudget, worldInfoBudgetIsAuto, markWorldInfoBudgetManual/);
});
