// Context audit P0 contract tests (2026-12-11).
//
// Locks the four P0 fixes from the 2026-12-11 context audit:
//  P0-1  memory model: empty classicModel follows the chat model
//        (app.mjs callMemoryModel) instead of throwing every turn;
//  P0-2  world info budget: triggered entries outrank constants in the
//        budget selection, and budget-cut entries surface in the Context
//        Viewer as gray "已裁剪" chips instead of vanishing silently;
//  P0-3  reconcile failures carry their error message and surface through
//        the throttled reporter (toast + activity journal event);
//  P0-4  world info import flattens ST nested key arrays
//        (key: [["a","b"]]) into OR triggers.
//
// Behavior tests drive the real stage modules; wiring is locked with
// text contracts (repo style: refactor/rename SHOULD fail these on purpose).

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { buildWorldInfoScan } from '../src/composables/send-pipeline/world-info-scan.mjs';
import { buildContextViewerSnapshot } from '../src/composables/send-pipeline/context-viewer-snapshot.mjs';
import { createMemoryReconcileReporter } from '../src/modules/memory-failure-report.mjs';
import { useRollingSummary } from '../src/composables/useRollingSummary.mjs';
import { createMemoryReconciler } from '../src/modules/memory-reconcile.mjs';

const read = (relative) => readFile(new URL(relative, import.meta.url), 'utf8');

// --- fixtures ------------------------------------------------------------

const mkEntry = ({ comment, content, keys = [], constant = false, order = 0 }) => ({
    comment, content, keys, constant, order,
    enabled: true, position: 'at_depth', depth: 4, scanDepth: null,
    probability: 100, useProbability: true, useRegex: false
});

// Deterministic token counting: 1 token per char.
const estimateTokens = (text) => String(text || '').length;

const runScan = (entries, contents, budget, requestDiagnostic = null) => buildWorldInfoScan({
    entries: entries.filter(e => e.enabled !== false),
    worldInfoSettings: { scanDepth: 2, maxDepth: 0 },
    postprocessedChatContents: contents,
    getWorldInfoTokenBudget: () => budget,
    estimateTokens,
    requestDiagnostic
});

// --- P0-2: budget priority ------------------------------------------------

test('world info budget keeps triggered entries before non-forced constants', () => {
    // 5 triggered entries (20 tokens each; T5 has the highest order) + 2
    // constants (40 each; C2 has the higher order). Budget 100: forced pair
    // (T5 + C2) = 60, then T4 + T3 fit exactly. The non-forced constant C1
    // and the lowest-priority triggered T2/T1 are cut.
    const triggered = [5, 4, 3, 2, 1].map(order => mkEntry({
        comment: `T${order}`, content: 'x'.repeat(20), keys: ['kw'], order
    }));
    const constants = [1, 2].map(order => mkEntry({
        comment: `C${order}`, content: 'y'.repeat(40), constant: true, order
    }));
    const contents = ['kw', 'noise'];
    const stage = runScan([...triggered, ...constants], contents, 100);

    const kept = stage.budgetedEntries.map(e => e.comment);
    // Triggered entries beyond the forced pair survive while the non-forced
    // constant is cut — under the old constants-first rule C1 would have
    // survived instead of T4/T3.
    assert.ok(kept.includes('T4') && kept.includes('T3'), `triggered beyond the forced pair must survive: ${kept}`);
    assert.ok(!kept.includes('C1'), `non-forced constant must drop before triggered entries: ${kept}`);
    assert.ok(kept.includes('T5') && kept.includes('C2'), 'forced pair (top triggered + top constant) always survives');

    const dropped = stage.droppedEntries.map(e => e.comment).sort();
    assert.deepEqual(dropped, ['C1', 'T1', 'T2'], `dropped set: ${dropped}`);
    const selected = new Set(stage.budgetedEntries);
    assert.equal(stage.droppedEntries.length + stage.budgetedEntries.length, 7);
    assert.equal(stage.droppedEntries.every(entry => !selected.has(entry)), true);
});

test('world info budget guarantees one top constant and one top triggered entry', () => {
    const entries = [
        mkEntry({ comment: 'T', content: 'x'.repeat(20), keys: ['kw'] }),
        mkEntry({ comment: 'C', content: 'y'.repeat(40), constant: true })
    ];
    const stage = runScan(entries, ['kw'], 5);
    assert.deepEqual(stage.budgetedEntries.map(e => e.comment).sort(), ['C', 'T']);
    assert.equal(stage.droppedEntries.length, 0);
});

test('world info budget 0 (unlimited) drops nothing', () => {
    const entries = [
        mkEntry({ comment: 'T', content: 'x'.repeat(20), keys: ['kw'] }),
        mkEntry({ comment: 'C', content: 'y'.repeat(40), constant: true })
    ];
    const stage = runScan(entries, ['kw'], 0);
    assert.equal(stage.budgetedEntries.length, 2);
    assert.equal(stage.droppedEntries.length, 0);
});

test('world info scan journal carries the dropped count', () => {
    let event = null;
    const requestDiagnostic = { behavior: (e) => { event = e; } };
    const entries = [
        mkEntry({ comment: 'T', content: 'x'.repeat(20), keys: ['kw'] }),
        mkEntry({ comment: 'C', content: 'y'.repeat(40), constant: true })
    ];
    runScan(entries, ['kw'], 5, requestDiagnostic);
    assert.equal(event.name, 'world_info_scan');
    assert.equal(event.meta.dropped, '0');
});

// --- P0-2: context viewer surfaces budget cuts ------------------------------

test('context viewer lists dropped entries with a cut marker', () => {
    const kept = mkEntry({ comment: 'kept-entry', content: 'ok', keys: ['kw'] });
    const cut = mkEntry({ comment: 'cut-entry', content: 'cut', keys: ['kw'] });
    const lastContextMessages = { value: null };
    const lastTriggeredWorldInfos = { value: null };

    buildContextViewerSnapshot({
        messages: [{ role: 'user', content: 'kw' }],
        budgetedEntries: [kept],
        droppedEntries: [cut],
        floorInfo: new Map(),
        getWorldInfoTriggerText: () => '常驻',
        isRoleMemoryContextContent: () => false,
        isVectorMemoryRecallContent: () => false,
        lastContextMessages,
        lastTriggeredWorldInfos
    });

    const list = lastTriggeredWorldInfos.value;
    assert.equal(list.length, 2);
    assert.equal(list[0].dropped, undefined);
    assert.equal(list[1].name, 'cut-entry');
    assert.equal(list[1].dropped, true);
    assert.equal(list[1].triggers, '已裁剪（超出预算）');
});

// --- P0-3: reconcile failure reporting --------------------------------------

test('memory failure reporter toasts once, throttles, and resets on success', () => {
    const toasts = [];
    const reporter = createMemoryReconcileReporter({ showToast: (msg) => toasts.push(msg) });

    reporter({ reason: 'failed', error: '记忆模型没有返回有效摘要' });
    assert.equal(toasts.length, 1, 'first failure toasts');
    assert.ok(toasts[0].includes('记忆总结失败'));
    assert.ok(toasts[0].includes('记忆模型没有返回有效摘要'));

    reporter({ reason: 'failed', error: 'again' });
    assert.equal(toasts.length, 1, 'second failure inside the throttle window stays silent');

    reporter({ reason: 'processed', processed: 1 });
    reporter({ reason: 'failed', error: 'after success' });
    assert.equal(toasts.length, 2, 'a successful reconcile resets the throttle');
});

test('useRollingSummary forwards every reconcile result to the reporter', async () => {
    const calls = [];
    const results = [
        { reason: 'failed', error: 'boom', processed: 0 },
        { reason: 'processed', processed: 2, folded: 0 }
    ];
    const { runRollingSummaryCheck } = useRollingSummary({
        currentCharacter: { value: { uuid: 'u1' } },
        chatHistory: { value: [] },
        memorySettings: { enabled: true, keepFloors: 16 },
        showToast: () => { },
        buildConversationTurnSnapshot: () => ({ turns: [] }),
        reconcileMemory: async () => results.shift(),
        reportReconcileResult: (result) => calls.push(result)
    });
    await runRollingSummaryCheck();
    await runRollingSummaryCheck();
    assert.equal(calls.length, 2);
    assert.equal(calls[0].reason, 'failed');
    assert.equal(calls[1].processed, 2);
});

test('memory reconciler returns the failure message with the failed reason', async () => {
    const makeLive = (turnCount) => {
        const turns = [];
        const turnCovers = new Map();
        const liveTurnIndex = new Map();
        const liveIndex = new Map();
        for (let turn = 1; turn <= turnCount; turn += 1) {
            const id = `m${turn}`;
            turns.push({ turn, userText: 'u', assistantText: 'a' });
            turnCovers.set(turn, [{ id, h: `h${turn}` }]);
            liveTurnIndex.set(id, turn);
            liveIndex.set(id, `h${turn}`);
        }
        return { turns, turnCount, turnCovers, liveTurnIndex, liveIndex };
    };
    const baseDeps = (live) => ({
        getSettings: () => ({ enabled: true, keepFloors: 2, summaryBatchSize: 2 }),
        getScopeId: () => 'scope-1',
        buildLiveSnapshot: () => live,
        getLedger: () => null,
        setLedger: () => { },
        saveLedgerNow: async () => { },
        loadLegacySummaries: () => null,
        loadLegacyProfile: () => null,
        loadLegacyFragments: async () => null,
        requestBatchDigest: async () => { },
        requestCompaction: async () => { },
        setProgress: () => { },
        clearProgress: () => { },
        makeId: () => `id-${Math.random()}`,
        now: () => 1,
        notifyAdoption: () => { },
        applyProjection: () => { }
    });

    const failing = createMemoryReconciler({
        ...baseDeps(makeLive(6)),
        requestBatchDigest: async () => { throw new Error('记忆模型没有返回有效摘要'); }
    });
    const failed = await failing.reconcile({});
    assert.equal(failed.reason, 'failed');
    assert.equal(failed.error, '记忆模型没有返回有效摘要');

    const empty = createMemoryReconciler({
        ...baseDeps(makeLive(6)),
        requestBatchDigest: async () => ({ digest: '' })
    });
    const emptyResult = await empty.reconcile({});
    assert.equal(emptyResult.reason, 'failed');
    assert.equal(emptyResult.error, '记忆模型没有返回有效摘要');
});

// --- wiring text contracts ---------------------------------------------------

test('app.mjs: empty memory model falls back to the chat model', async () => {
    const source = await read('../src/modules/app.mjs');
    assert.ok(
        source.includes("String(memorySettings.classicModel || '').trim() || String(syncChatModelFromPresets() || '').trim()"),
        'callMemoryModel must resolve the chat model when classicModel is empty'
    );
    assert.ok(
        !source.includes("if (!model) throw new Error('请先选择记忆模型');"),
        'the old unconditional 请先选择记忆模型 throw must be gone'
    );
});

test('world-info-normalize.mjs: nested world info key arrays are flattened on normalize', async () => {
    const source = await read('../src/modules/world-info-normalize.mjs');
    assert.ok(
        source.includes('keys = keys\n                    .flatMap(k => (Array.isArray(k) ? k : [k]))'),
        'normalizeWorldInfoEntry must flatten nested key groups into OR triggers'
    );
});

test('app.mjs: rolling summary wiring carries the failure reporter', async () => {
    const source = await read('../src/modules/app.mjs');
    assert.ok(
        source.includes('reportReconcileResult: createMemoryReconcileReporter({ showToast })'),
        'useRollingSummary must receive the failure reporter'
    );
    assert.ok(
        source.includes("import { createMemoryReconcileReporter } from './memory-failure-report.mjs';"),
        'the reporter module must be imported'
    );
});

test('useMessageSender: dropped entries flow into the context viewer snapshot', async () => {
    const source = await read('../src/composables/useMessageSender.mjs');
    assert.ok(
        source.includes('const { budgetedEntries, droppedEntries, wiGroups } = worldInfoStage;'),
        'the scan stage destructure must carry droppedEntries'
    );
    const snapshotSource = await read('../src/composables/send-pipeline/context-viewer-snapshot.mjs');
    assert.ok(snapshotSource.includes('dropped: true'));
    const dialogSource = await read('../src/components/common/ModalDialog.vue');
    assert.ok(dialogSource.includes('wi.dropped'), 'the viewer must render dropped chips distinctly');
});

test('memory-failure-report: journal event name and throttle window are pinned', async () => {
    const source = await read('../src/modules/memory-failure-report.mjs');
    assert.ok(source.includes("name: 'memory_reconcile'"));
    assert.ok(source.includes('TOAST_THROTTLE_MS = 10 * 60 * 1000'));
});
