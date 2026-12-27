// Behavior tests for the recycle bin pure model (storage-management B3).
import test from 'node:test';
import assert from 'node:assert/strict';

import {
    BIN_RETENTION_DAYS,
    binExpiringSoon,
    binKindLabel,
    binRemainingDays,
    binTotals,
    shapeBinEntries
} from '../src/modules/recycle-bin-model.mjs';

const DAY = 86400000;
const NOW = 100 * DAY;

test('retention is pinned at 30 days', () => {
    assert.equal(BIN_RETENTION_DAYS, 30);
});

test('kind labels cover every snapshot kind', () => {
    assert.equal(binKindLabel('card'), '角色卡');
    assert.equal(binKindLabel('world'), '世界书');
    assert.equal(binKindLabel('preset'), '预设');
    assert.equal(binKindLabel('regex'), '正则');
    assert.equal(binKindLabel('template'), 'UI 模板');
    assert.equal(binKindLabel('mystery'), '条目');
});

test('remaining days clamp into 0..30 and flag the last three days', () => {
    const expires = NOW + 10 * DAY;
    assert.equal(binRemainingDays(expires, NOW), 10);
    assert.equal(binRemainingDays(NOW + 3 * DAY, NOW), 3);
    assert.equal(binRemainingDays(NOW + 2 * DAY, NOW), 2);
    assert.equal(binExpiringSoon(NOW + 2 * DAY, NOW), true);
    assert.equal(binExpiringSoon(NOW + 10 * DAY, NOW), false);
    assert.equal(binRemainingDays(NOW - DAY, NOW), 0, 'expired entries clamp at 0');
    assert.equal(binRemainingDays(NOW + 90 * DAY, NOW), 30, 'beyond retention clamps at 30');
});

test('shape: totals merge payload and held bytes, newest delete first', () => {
    const entries = shapeBinEntries([
        { id: 'old', kind: 'preset', title: '旧', state: 'held', deletedAt: NOW - DAY, expiresAt: NOW + 29 * DAY, payloadBytes: 100, heldBytes: 40, heldMediaCount: 1 },
        { id: 'new', kind: 'card', title: '新', state: 'held', deletedAt: NOW, expiresAt: NOW + 30 * DAY, payloadBytes: 900, heldBytes: 0, heldMediaCount: 0 }
    ], NOW);
    assert.equal(entries.length, 2);
    assert.equal(entries[0].id, 'new', 'most recently deleted first');
    assert.equal(entries[1].totalBytes, 140, 'held media joins the payload bytes');
    assert.equal(entries[0].remainingDays, 30);
    assert.equal(entries[0].kindLabel, '角色卡');
});

test('shape tolerates malformed entries', () => {
    const entries = shapeBinEntries([null, {}, { id: 'ok', kind: 'regex', title: 'R', deletedAt: 5 }], NOW);
    assert.equal(entries.length, 1);
    assert.equal(entries[0].kindLabel, '正则');
});

test('totals count entries and bytes', () => {
    const entries = shapeBinEntries([
        { id: 'a', kind: 'preset', title: 'a', deletedAt: 2, payloadBytes: 10, heldBytes: 5 },
        { id: 'b', kind: 'card', title: 'b', deletedAt: 1, payloadBytes: 20, heldBytes: 0 }
    ], NOW);
    assert.deepEqual(binTotals(entries), { count: 2, bytes: 35 });
});
