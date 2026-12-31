// pointer-list-sortable contract — entry-list redesign A (2026-12-31).
//
// The drag engine for the world-info / preset sort mode. The slot math is a
// pure export and is behavior-tested here; the pointer orchestration (which
// needs a real DOM) is locked by source contracts, and the panel wiring is
// locked in tests/preset-groups-contract.test.mjs.
//
// `target` semantics: the dragged row's final index — splicing the item out
// at `index` and back in at `target` reproduces the on-screen slot order.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { computeDropIndex } from '../src/modules/pointer-list-sortable.mjs';

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), 'utf8').then(t => t.replace(/\r\n/g, '\n'));

const rows = ({ count, pitch, firstTop = 0, grabOffset = 0, contentY = 0, index = 0 }) =>
    computeDropIndex({ index, count, pitch, firstTop, grabOffset, contentY });

test('a single-row (or zero-pitch) list never reports a move', () => {
    assert.equal(rows({ index: 0, count: 1, pitch: 56, contentY: 999 }), 0, 'count 1 keeps its index');
    assert.equal(rows({ index: 2, count: 5, pitch: 0, contentY: 999 }), 2, 'zero pitch keeps its index');
});

test('the dragged row lands on the slot under the pointer', () => {
    // 5 rows of 60px starting at top 0, pointer grabs row 0 at its top edge.
    // Dragging the pointer down N slots puts the row at slot N.
    const base = { count: 5, pitch: 60, firstTop: 0, grabOffset: 0 };
    assert.equal(rows({ ...base, index: 0, contentY: 0 }), 0, 'pointer at slot 0 stays');
    assert.equal(rows({ ...base, index: 0, contentY: 130 }), 2, 'half past slot 2 rounds down');
    assert.equal(rows({ ...base, index: 0, contentY: 160 }), 3, 'exactly slot 3');
    assert.equal(rows({ ...base, index: 0, contentY: 1000 }), 4, 'far below clamps to the last slot');
    assert.equal(rows({ ...base, index: 0, contentY: -1000 }), 0, 'far above clamps to the first slot');
});

test('the grab offset shifts the slot by where the row was held', () => {
    // Held 30px into a 60px row: the row's top (not the pointer) picks the slot.
    const base = { count: 4, pitch: 60, firstTop: 0, grabOffset: 30 };
    assert.equal(rows({ ...base, index: 1, contentY: 30 }), 0, 'row top at 0 → slot 0');
    assert.equal(rows({ ...base, index: 1, contentY: 90 }), 1, 'row top at 60 → slot 1');
});

test('scroll-content coordinates offset by the scrolled first row', () => {
    // firstTop is measured in scroll-content space: scrolling the list down
    // 120px moves firstTop to 120 without changing the result.
    const scrolled = { count: 3, pitch: 50, firstTop: 120, grabOffset: 0, index: 0, contentY: 220 };
    assert.equal(computeDropIndex(scrolled), 2, 'slot math survives scroll offset');
});

test('pointer orchestration contracts (touch gate, lift, edge scroll, settle)', async () => {
    const src = await read('src/modules/pointer-list-sortable.mjs');
    // Touch drags start only at the grip; mouse drags start anywhere on the row.
    assert.match(src, /pointerType === 'touch' && !\(target && target\.closest\(gripSelector\)\)/, 'touch drag is grip-gated');
    assert.match(src, /gripSelector = '\.entry-sort-grip'/, 'grip selector default');
    // The dragged row floats above its siblings while the pointer moves.
    assert.match(src, /classList\.add\('entry-sort-row--lift'\)/, 'lift class added on drag');
    assert.match(src, /classList\.remove\('entry-sort-row--lift'\)/, 'lift class removed on commit');
    // Edge auto-scroll keeps long lists reachable mid-drag.
    assert.match(src, /scrollTop \+=/, 'auto-scrolls down at the bottom edge');
    assert.match(src, /scrollTop -=/, 'auto-scrolls up at the top edge');
    // The settle animation honors the reduced-motion duration from the caller.
    assert.match(src, /animationMs <= 0/, 'zero duration commits immediately');
    assert.match(src, /setTimeout\(commit, animationMs \+ 30\)/, 'settle animates before the commit');
    // Commit semantics: one onReorder(from, to) with the splice-order indices.
    assert.match(src, /onReorder\(drag\.index, target\)/, 'commit reports (from, to)');
    // The commit must not depend on rAF having run: the release recomputes the
    // slot from the last pointer position (throttled/hidden-tab rAF otherwise
    // leaves the stale target and the drag becomes a no-op).
    assert.match(src, /const onPointerUp = \(\) => \{[\s\S]{0,600}drag\.target = computeDropIndex\(/, 'release recomputes the slot (rAF-independent commit)');
    // destroy must drop both the container listener and the in-flight window listeners.
    assert.match(src, /container\.removeEventListener\('pointerdown', onPointerDown\)/, 'destroy unbinds the container');
});

test('EntryListRow is the one row component both panels render', async () => {
    const row = await read('src/components/common/EntryListRow.vue');
    // Sort-mode anatomy: grip strip with the order number; single-line name.
    assert.match(row, /class="entry-sort-grip[\s\S]*?touch-none/, 'grip strip disables touch-action for drags');
    assert.match(row, /class="entry-sort-row/, 'rows carry the binder contract class');
    assert.match(row, /v-if="sortMode"[\s\S]*?truncate/, 'sort mode truncates to one line');
    // Browse anatomy: 2-line clamp, chip + meta subline, toggle + chevron.
    assert.match(row, /line-clamp-2/, 'browse mode clamps names at two lines');
    assert.match(row, /rounded-full bg-gray-100/, 'chip stays neutral (dark-mode safe)');
    assert.match(row, /settings-toggle-input/, 'browse rows keep the inline toggle');
    assert.match(row, /@click="!sortMode && \$emit\('open'\)"/, 'row tap opens the editor outside sort mode');
    assert.match(row, /@click\.stop/, 'toggle tap does not open the editor');
});
