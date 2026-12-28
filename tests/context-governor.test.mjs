// Governor planner + pressure-compaction triggers (plan v2 §8.2 core):
// the yield order, the forced WI guarantees, held-floor reporting, the hard
// zone verdict, and the rolling-summary squeeze that serves `pressure` /
// `idle` / `model-switch`.

import test from 'node:test';
import assert from 'node:assert/strict';
import { planContextTrim, describeHardBoundary } from '../src/modules/context-governor.mjs';
import { useRollingSummary } from '../src/composables/useRollingSummary.mjs';

// 1 token per char; lists sum their messages.
const estimateTokens = (text) => String(text || '').length;
const estimateMessagesTokens = (list) => (list || []).reduce((sum, m) => sum + estimateTokens(m?.content), 0);

const wi = (comment, { content = 'w'.repeat(100), constant = false, order = 0 } = {}) => ({
    comment, content, constant, order
});

const message = (content, extra = {}) => ({ role: 'user', content, ...extra });

const fixedSystem = () => message('[System] fixed settings', { role: 'system' });

test('normal zone: under the soft line nothing is planned away', () => {
    const messages = [fixedSystem(), message('hello', { _contextFloor: 1 })];
    const plan = planContextTrim({
        messages, capacityTokens: 100000, outputReserved: 1000,
        estimateTokens, estimateMessagesTokens, minProtectedFloors: 6
    });
    assert.equal(plan.zone, 'normal');
    assert.deepEqual(plan.wiDrop, []);
    assert.deepEqual(plan.heldFloors, []);
    assert.equal(plan.needsCompaction, false);
});

test('pressure yield order: constants give way before triggered entries, lowest order first', () => {
    const entries = {
        tHigh: wi('T-high', { content: 'x'.repeat(1000), constant: false, order: 9 }),
        tLow: wi('T-low', { content: 'x'.repeat(1000), constant: false, order: 1 }),
        cHigh: wi('C-high', { content: 'y'.repeat(1000), constant: true, order: 9 }),
        cLow: wi('C-low', { content: 'y'.repeat(1000), constant: true, order: 1 })
    };
    // Realistic shape: the assembled message content already contains the
    // joined WI text (the scan's joinContent merge).
    const joined = Object.values(entries).map(e => `[${e.comment}]\n${e.content}`).join('\n\n');
    const messages = [
        message('x'.repeat(18000), { role: 'system' }),
        message(joined, { _worldInfoEntries: Object.values(entries) })
    ];
    const plan = planContextTrim({
        messages, capacityTokens: 25000, outputReserved: 50,
        estimateTokens, estimateMessagesTokens, minProtectedFloors: 6
    });
    assert.equal(plan.zone, 'pressure');
    // constants yield first, lowest order first; the top constant (C-high)
    // and the top triggered (T-high) survive the forced pair.
    const dropped = plan.wiDrop.map(item => item.entry.comment);
    assert.deepEqual(dropped, ['C-low', 'T-low'], `yield order: ${dropped}`);
    assert.ok(!dropped.includes('C-high') && !dropped.includes('T-high'), 'forced pair survives');
    // 2 entries × 1000 chars freed
    assert.equal(plan.wiDropTokens, 2000);
});

test('held floors: only beyond the live window are reported, oldest first', () => {
    const floor = (n, live) => message('f'.repeat(2700), {
        _contextFloor: n, ...(live ? {} : { _contextZone: 'held' })
    });
    const messages = [
        fixedSystem(),
        message('memory digest', { _memoryDigest: true }),
        floor(1), floor(2), floor(3), floor(4), floor(5),
        floor(6, true), floor(7, true)
    ];
    const plan = planContextTrim({
        messages, capacityTokens: 20000, outputReserved: 50,
        estimateTokens, estimateMessagesTokens, minProtectedFloors: 2,
        compactionAvailable: true
    });
    assert.equal(plan.zone, 'pressure');
    assert.deepEqual(plan.heldFloors, [1, 2, 3, 4, 5], 'held floors oldest first, live window untouched');
    assert.equal(plan.needsCompaction, true, 'above target + held floors + compaction available');
});

test('needsCompaction is gated on compaction availability and the shrink target', () => {
    const messages = [
        fixedSystem(),
        message('h'.repeat(8000), { _contextFloor: 1, _contextZone: 'held' }),
        message('l'.repeat(8000), { _contextFloor: 2 })
    ];
    const base = { messages, outputReserved: 50, estimateTokens, estimateMessagesTokens, minProtectedFloors: 1 };
    // big capacity → far from the soft line → normal, no compaction needed
    assert.equal(planContextTrim({ ...base, capacityTokens: 100000, compactionAvailable: true }).needsCompaction, false);
    // in the pressure band but no memory pipeline → fail-open, no compaction
    const tiny = planContextTrim({ ...base, capacityTokens: 20000, compactionAvailable: false });
    assert.equal(tiny.zone, 'pressure');
    assert.equal(tiny.needsCompaction, false);
    assert.equal(tiny.heldFloors.length, 1, 'the held floor is still reported for the journal');
});

test('hard zone: input over the hard cap refuses even with yieldable WI entries', () => {
    const messages = [
        fixedSystem(),
        message('scene', { _worldInfoEntries: [wi('T', { content: 'x'.repeat(500) })] }),
        message('u'.repeat(600), {})
    ];
    const plan = planContextTrim({
        messages, capacityTokens: 700, outputReserved: 200,
        estimateTokens, estimateMessagesTokens, minProtectedFloors: 6
    });
    assert.equal(plan.zone, 'hard');
    assert.deepEqual(plan.wiDrop, [], 'the hard verdict short-circuits the WI plan');
});

test('describeHardBoundary lists the protected categories present', () => {
    const detail = describeHardBoundary([
        message('[System]', { role: 'system' }),
        message('digest', { _memoryDigest: true }),
        message('floor', { _contextFloor: 1 }),
        message('user input', {})
    ]);
    assert.equal(detail.hasFixedSettings, true);
    assert.equal(detail.hasMemoryProducts, true);
    assert.equal(detail.hasLiveWindow, true);
    assert.equal(detail.inputChars, 'user input'.length);
});

// --- pressure compaction triggers (useRollingSummary §4.4) ------------------

const buildSummaryDeps = () => {
    const memorySettings = { enabled: true, keepFloors: 16 };
    const calls = { reconcile: 0, results: [] };
    const deps = {
        currentCharacter: { value: { uuid: 'u1' } },
        chatHistory: { value: [] },
        memorySettings,
        showToast: () => { },
        buildConversationTurnSnapshot: () => ({ turns: [] }),
        reconcileMemory: async () => {
            calls.reconcile += 1;
            return { processed: 2, folded: 0, reason: 'processed' };
        },
        reportReconcileResult: () => { },
        pressureKeepFloors: 6,
        getContextCapacity: () => ({ tokens: 1000, source: 'default' }),
        getMaxOutputTokens: () => 100
    };
    return { deps, memorySettings, calls };
};

test('pressure squeeze: the window drops to the live floor and is restored', async () => {
    const { deps, memorySettings } = buildSummaryDeps();
    const { requestPressureCompaction } = useRollingSummary(deps);
    const result = await requestPressureCompaction({ reason: 'pressure' });
    assert.equal(result.processed, 2);
    assert.equal(memorySettings.keepFloors, 16, 'the original window is restored after the run');
});

test('pressure squeeze is serialized: a second trigger while busy returns busy', async () => {
    const { deps } = buildSummaryDeps();
    let release;
    deps.reconcileMemory = () => new Promise(resolve => { release = () => resolve({ processed: 1, reason: 'processed' }); });
    const { requestPressureCompaction } = useRollingSummary(deps);
    const first = requestPressureCompaction();
    const second = await requestPressureCompaction();
    assert.deepEqual(second, { processed: 0, folded: 0, reason: 'busy' });
    release();
    assert.equal((await first).processed, 1);
});

test('idle prediction fires only when the projected usage crosses the soft line', async () => {
    const { deps } = buildSummaryDeps();
    let squeezes = 0;
    deps.reconcileMemory = async () => { squeezes += 1; return { processed: 1, reason: 'processed' }; };
    const { maybeIdlePressureCompaction } = useRollingSummary(deps);
    // 700 in + 100 out + 100 reserved = 900 > 0.8 × 1000 → squeeze
    assert.equal(maybeIdlePressureCompaction({ inputTokens: 700, outputTokens: 100 }), true);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(squeezes, 1, 'the background squeeze started');
    // 500 + 100 + 100 = 700 ≤ 800 → no squeeze
    assert.equal(maybeIdlePressureCompaction({ inputTokens: 500, outputTokens: 100 }), false);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(squeezes, 1);
});

test('memory disabled: pressure and idle paths are no-ops', async () => {
    const { deps, memorySettings } = buildSummaryDeps();
    memorySettings.enabled = false;
    let squeezes = 0;
    deps.reconcileMemory = async () => { squeezes += 1; return { processed: 0, reason: 'disabled' }; };
    const { requestPressureCompaction, maybeIdlePressureCompaction } = useRollingSummary(deps);
    assert.deepEqual(await requestPressureCompaction(), { processed: 0, folded: 0, reason: 'disabled' });
    assert.equal(maybeIdlePressureCompaction({ inputTokens: 99999, outputTokens: 99999 }), false);
    assert.equal(squeezes, 0);
});
