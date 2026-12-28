// Pure-function contract for the capacity era (plan 上下文容量与软阈值方案 v2
// §8.1): resolution priority, probe sanity, K conversion/validation, the
// threshold formulas and the three-zone classification.

import test from 'node:test';
import assert from 'node:assert/strict';
import {
    DEFAULT_CONTEXT_CAPACITY,
    PROBE_SANITY_MAX,
    PRESSURE_COMPACTION_TIMEOUT_MS,
    contextHardGuard,
    kToTokens,
    tokensToK,
    validateCapacityK,
    resolveContextCapacity,
    softTriggerTokens,
    trimTargetTokens,
    hardInputLimit,
    classifyUsage
} from '../src/modules/context-capacity.mjs';

const overrides = (map) => ({ ...map });
const windows = (map) => ({ ...map });

test('resolution priority: manual override > sanitized probe > default 256K', () => {
    const fallback = resolveContextCapacity({ overrides: {}, windows: {}, providerId: 'p', model: 'm' });
    assert.deepEqual(fallback, { tokens: DEFAULT_CONTEXT_CAPACITY, source: 'default' });
    const resolved = resolveContextCapacity({
        overrides: overrides({ 'p|m': 32768 }),
        windows: windows({ 'p|m': { contextWindow: 131072, maxOutputTokens: null } }),
        providerId: 'p', model: 'm'
    });
    assert.deepEqual(resolved, { tokens: 32768, source: 'manual' });
    const auto = resolveContextCapacity({
        overrides: {}, windows: windows({ 'p|m': { contextWindow: 131072, maxOutputTokens: null } }),
        providerId: 'p', model: 'm'
    });
    assert.deepEqual(auto, { tokens: 131072, source: 'auto' });
    assert.equal(resolveContextCapacity({ overrides: {}, windows: {}, providerId: 'p', model: 'm' }).source, 'default');
});

test('switching providerId|model hits different rows; missing keys fall through', () => {
    const table = {
        overrides: overrides({ 'p1|a': 16384 }),
        windows: windows({ 'p1|b': { contextWindow: 8192, maxOutputTokens: null } })
    };
    assert.deepEqual(resolveContextCapacity({ ...table, providerId: 'p1', model: 'a' }), { tokens: 16384, source: 'manual' });
    assert.deepEqual(resolveContextCapacity({ ...table, providerId: 'p1', model: 'b' }), { tokens: 8192, source: 'auto' });
    assert.deepEqual(resolveContextCapacity({ ...table, providerId: 'p2', model: 'a' }), { tokens: 262144, source: 'default' });
});

test('probe sanity: garbage values are treated as unknown; manual entries are never sanitized', () => {
    const garbage = [
        { contextWindow: 0, maxOutputTokens: null },
        { contextWindow: -5, maxOutputTokens: null },
        { contextWindow: 'abc', maxOutputTokens: null },
        { contextWindow: PROBE_SANITY_MAX + 1, maxOutputTokens: null },
        { maxOutputTokens: 4096 }
    ];
    for (const record of garbage) {
        const resolved = resolveContextCapacity({ overrides: {}, windows: windows({ 'p|m': record }), providerId: 'p', model: 'm' });
        assert.equal(resolved.source, 'default', `garbage probe (${JSON.stringify(record)}) falls back to default`);
    }
    // exactly at the sanity cap: a real 2M report still counts
    assert.deepEqual(
        resolveContextCapacity({ overrides: {}, windows: windows({ 'p|m': { contextWindow: PROBE_SANITY_MAX, maxOutputTokens: null } }), providerId: 'p', model: 'm' }),
        { tokens: PROBE_SANITY_MAX, source: 'auto' }
    );
    // manual values are NOT subject to the probe cap
    assert.deepEqual(
        resolveContextCapacity({ overrides: overrides({ 'p|m': 4 * 1024 * 1024 }), windows: {}, providerId: 'p', model: 'm' }).source,
        'manual'
    );
});

test('K conversion: 1K = 1024 tokens; validation reports instead of clamping', () => {
    assert.equal(kToTokens(256), 262144);
    assert.equal(tokensToK(262144), 256);
    assert.equal(tokensToK(2048), 2);
    assert.ok(Number.isNaN(kToTokens('abc')));

    assert.deepEqual(validateCapacityK(256), { ok: true, tokens: 262144, error: '' });
    assert.equal(validateCapacityK(7).ok, false, 'below 8K rejected');
    assert.equal(validateCapacityK(4097).ok, false, 'above 4096K rejected');
    assert.equal(validateCapacityK(25.5).ok, false, 'fractions rejected');
    assert.equal(validateCapacityK('abc').ok, false);
    // the verdict carries the exact input, no silent coercion
    assert.equal(validateCapacityK(7).tokens, NaN);
});

test('threshold formulas: the 256K / O=4K example table pins exactly', () => {
    const W = 262144;
    assert.equal(softTriggerTokens(W), 209715);
    assert.equal(trimTargetTokens(W), 183500);
    assert.equal(hardInputLimit(W, 4096), 256048);
    assert.equal(contextHardGuard(W), 2000);
    // small windows: the guard floors at 256
    assert.equal(contextHardGuard(8192), 256);
    assert.equal(hardInputLimit(8192, 4096), 8192 - 4096 - 256);
});

test('three-zone classification: boundary values at exactly 80% and 70%', () => {
    const W = 262144;
    const O = 4096;
    const soft = softTriggerTokens(W);
    // exactly at the soft line (used = softLimit): still normal
    assert.equal(classifyUsage({ inputTokens: soft - O, outputReserved: O, capacityTokens: W }).zone, 'normal');
    // one token over the soft line with room to shrink: pressure
    assert.equal(classifyUsage({ inputTokens: soft - O + 1, outputReserved: O, capacityTokens: W }).zone, 'pressure');
    // above the hard input cap: hard, even though WI entries exist
    const hardCap = hardInputLimit(W, O);
    assert.equal(classifyUsage({ inputTokens: hardCap + 1, outputReserved: O, capacityTokens: W }).zone, 'hard');
    // the plan's 70% target feeds the governor's shrink loop, not the zone
    assert.equal(trimTargetTokens(W), 183500);
});

test('degenerate configurations: O larger than the capacity is unusable (hard)', () => {
    const verdict = classifyUsage({ inputTokens: 1000, outputReserved: 9000, capacityTokens: 8192 });
    assert.equal(verdict.zone, 'hard');
    assert.ok(verdict.hardInputCap <= 0);
});

test('the pressure wait constant matches the plan spec (30s)', () => {
    assert.equal(PRESSURE_COMPACTION_TIMEOUT_MS, 30000);
});
