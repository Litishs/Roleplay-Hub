// Contract locks for the context-window selector (steward M1 A2).

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { selectContextTurns, rangesFromTurns } from '../src/modules/context-window.mjs';

// Two floors per turn: turn t owns 0-based indexes [2t-2, 2t-1].
const pairFloors = (totalTurns) => Array.from({ length: totalTurns }, (_, i) => [2 * i, 2 * i + 1]);
const zoneOf = (sel, t) => sel.zones.get(t);
const byZone = (sel, name, totalTurns) => {
    const out = [];
    for (let t = 1; t <= totalTurns; t++) if (zoneOf(sel, t) === name) out.push(t);
    return out;
};

test('selector: everything stays in the window when history is short', () => {
    const sel = selectContextTurns({ totalFloors: 16, keepFloors: 16, turnFloors: pairFloors(8), coveredRanges: [] });
    assert.deepEqual(byZone(sel, 'window', 8), [1, 2, 3, 4, 5, 6, 7, 8]);
    assert.equal(sel.counts.held, 0);
    assert.equal(sel.counts.covered, 0);
});

test('selector: covered turns leave, uncovered turns outside the window are held (fail open)', () => {
    // 60 turns / 120 floors / 16-floor window -> window 53-60, removable 1-52.
    const sel = selectContextTurns({
        totalFloors: 120,
        keepFloors: 16,
        turnFloors: pairFloors(60),
        coveredRanges: [{ fromTurn: 1, toTurn: 12 }]
    });
    assert.deepEqual(byZone(sel, 'window', 60), [53, 54, 55, 56, 57, 58, 59, 60]);
    assert.deepEqual(byZone(sel, 'covered', 60), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    const held = byZone(sel, 'held', 60);
    assert.deepEqual([held[0], held[held.length - 1]], [13, 52]);
    assert.equal(sel.counts.held, 40);
});

test('selector: a turn straddling the cut stays in the window', () => {
    // 6 floors, keep 3 -> candidateCount 3: turn 2 owns indexes [2,3], and 3
    // is at the cut, so turn 2 stays; only turn 1 is outside.
    const sel = selectContextTurns({ totalFloors: 6, keepFloors: 3, turnFloors: pairFloors(3), coveredRanges: [{ fromTurn: 1, toTurn: 1 }] });
    assert.equal(zoneOf(sel, 1), 'covered');
    assert.equal(zoneOf(sel, 2), 'window');
    assert.equal(zoneOf(sel, 3), 'window');
});

test('selector: without coverage nothing is evicted (fail open)', () => {
    const sel = selectContextTurns({ totalFloors: 120, keepFloors: 16, turnFloors: pairFloors(60), coveredRanges: [] });
    assert.equal(sel.counts.covered, 0);
    assert.equal(sel.counts.held, 52);
    assert.equal(sel.counts.window, 8);
});

test('selector: holey coverage evicts only covered turns', () => {
    const sel = selectContextTurns({
        totalFloors: 40,
        keepFloors: 8,
        turnFloors: pairFloors(20),
        coveredRanges: [{ fromTurn: 1, toTurn: 4 }, { fromTurn: 7, toTurn: 9 }]
    });
    // candidateCount 32 -> removable turns 1..16 (max index 2t-1 < 32).
    assert.deepEqual(byZone(sel, 'covered', 20), [1, 2, 3, 4, 7, 8, 9]);
    const held = byZone(sel, 'held', 20);
    assert.deepEqual([held[0], held[held.length - 1]], [5, 16]);
});

test('selector: never evicts a turn the budget backstop would need - window floor is respected', () => {
    // Pathological: keepFloors 0 -> candidateCount = totalFloors -> every turn
    // is outside the window; only covered ones may leave.
    const sel = selectContextTurns({ totalFloors: 10, keepFloors: 0, turnFloors: pairFloors(5), coveredRanges: [{ fromTurn: 2, toTurn: 3 }] });
    assert.deepEqual(byZone(sel, 'covered', 5), [2, 3]);
    assert.deepEqual(byZone(sel, 'held', 5), [1, 4, 5]);
    assert.equal(sel.counts.window, 0);
});

test('rangesFromTurns merges contiguous runs', () => {
    assert.deepEqual(
        rangesFromTurns(new Set([1, 2, 3, 7, 9, 10])),
        [{ fromTurn: 1, toTurn: 3 }, { fromTurn: 7, toTurn: 7 }, { fromTurn: 9, toTurn: 10 }]
    );
    assert.deepEqual(rangesFromTurns(new Set()), []);
});

test('contract: the assembler wires the selector and takes covered ranges from the caller', async () => {
    const assembly = await readFile(new URL('../src/composables/send-pipeline/message-assembly.mjs', import.meta.url), 'utf8');
    assert.match(assembly, /import \{ selectContextTurns \} from '[^']*context-window\.mjs'/);
    assert.match(assembly, /getCoveredTurnRanges/);
    assert.match(assembly, /_contextZone/);
    const sender = await readFile(new URL('../src/composables/useMessageSender.mjs', import.meta.url), 'utf8');
    assert.match(sender, /getCoveredTurnRanges/);
    const app = await readFile(new URL('../src/modules/app.mjs', import.meta.url), 'utf8');
    assert.match(app, /getCoveredTurnRanges/);
    assert.match(app, /projectCoveredRanges/);
});

test('contract: the digest scheduler receives real window turns (A1)', async () => {
    const reconcile = await readFile(new URL('../src/modules/memory-reconcile.mjs', import.meta.url), 'utf8');
    assert.match(reconcile, /windowTurns:\s*live\.windowTurns/);
    const summary = await readFile(new URL('../src/modules/memory-summary.mjs', import.meta.url), 'utf8');
    assert.match(summary, /state\.windowTurns/);
    const app = await readFile(new URL('../src/modules/app.mjs', import.meta.url), 'utf8');
    assert.match(app, /windowTurns/);
    const rolling = await readFile(new URL('../src/composables/useRollingSummary.mjs', import.meta.url), 'utf8');
    // The toast must never blur the two units again: floors say 楼, turns say 轮.
    assert.match(rolling, /保留窗口（\$\{memorySettings\.keepFloors\} 楼）/);
});

test('contract: memory model calls land in the usage journal (A3)', async () => {
    const app = await readFile(new URL('../src/modules/app.mjs', import.meta.url), 'utf8');
    assert.match(app, /callMemoryModel = async \(messages, signal, temperature, usageMeta = null\)/);
    assert.match(app, /type: 'memory'/);
    assert.match(app, /摘要 第\$\{batch\.fromTurn\}–\$\{batch\.toTurn\} 轮/);
    assert.match(app, /压实 L\$\{Number\(group\?\.level\) \|\| 1\}/);
});

test('contract: the usage summary values wrap instead of overlapping (A4)', async () => {
    const panel = await readFile(new URL('../src/components/views/UsageStatsPanel.vue', import.meta.url), 'utf8');
    const css = await readFile(new URL('../assets/css/styles.css', import.meta.url), 'utf8');
    // 2026-12-28 dashboard: the KPI values and their sub lines wrap inside the
    // grid cell (the card is a fixed-width tile on phones), so a long model
    // name or token count can never overflow its cell.
    assert.match(panel, /class="usage-kpi-value"/, 'the KPI value uses the wrapping tile value');
    assert.match(panel, /usage-kpi-sub usage-kpi-sub--wrap/);
    assert.match(css, /\.usage-kpi-value \{[\s\S]{0,400}overflow-wrap: anywhere;/);
    assert.match(css, /\.usage-kpi-sub--wrap \{\s*overflow-wrap: anywhere;/);
});
