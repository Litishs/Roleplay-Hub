import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

// Phase 4.3 startup performance: the critical path to first chat paint is
// loadData() -> session restore. Everything display-only (quota/model/status
// probes, author notice, embedding autoload) runs after it, and loadData's
// storage reads are issued as one parallel batch.

const read = (url) => readFile(url, 'utf8').then((s) => s.replace(/\r\n/g, '\n'));

test('useDataLoader batches all storage reads into a single Promise.all', async () => {
    const src = await read(new URL('../src/composables/useDataLoader.mjs', import.meta.url));
    // strip comment lines so the deprecated recent_times note does not match
    const code = src.split('\n').filter((line) => !line.trim().startsWith('//')).join('\n');
    assert.ok(code.includes('await Promise.all(['), 'storage reads are issued as one parallel batch');
    // P2-B: exactly one sequential read remains — the migration branch's
    // legacy blob read, which only runs when the index is absent (a
    // dependent read by definition).
    const awaitedReads = code.match(/await\s+getStoredValue\(/g) || [];
    assert.equal(awaitedReads.length, 1, `only the migration legacy read is sequential (found ${awaitedReads.length})`);
    assert.ok(code.includes("const legacyChars = await getStoredValue('characters');"),
        'the sequential read is the frozen blob on the migration branch');
    const batchedReads = code.match(/\n\s+getStoredValue\('/g) || [];
    assert.ok(batchedReads.length >= 20, `all reads live in the parallel batch (found ${batchedReads.length})`);
    assert.ok(code.includes("getStoredValue('character_index')"), 'the index keys the roster load');
});

test('author-notice check runs after session restore (non-blocking for chat paint)', async () => {
    const app = await read(new URL('../src/modules/app.mjs', import.meta.url));
    const restoreIdx = app.indexOf('// Restore Last Active Session');
    const noticeIdx = app.indexOf("getStoredValue('author_notice_seen')");
    assert.ok(restoreIdx > 0, 'restore marker present');
    assert.ok(noticeIdx > restoreIdx, 'author notice check must come after the restore chain');
});

test('display-only network probes run after the restore chain', async () => {
    const app = await read(new URL('../src/modules/app.mjs', import.meta.url));
    const restoreIdx = app.indexOf('// Restore Last Active Session');
    const afterRestore = app.slice(restoreIdx);
    for (const marker of ['fetchQuota();', 'fetchAllConfiguredProviderModels();', 'checkAllStatuses();']) {
        assert.ok(afterRestore.includes(marker), `${marker} must run after session restore`);
    }
});

test('the removed embedding autoload no longer exists on the startup chain', async () => {
    const app = await read(new URL('../src/modules/app.mjs', import.meta.url));
    // v6 L3: the on-device embedding stack is gone, so nothing may schedule
    // a model load (WASM weights, idle callbacks) during startup anymore.
    assert.ok(!app.includes('scheduleLocalEmbeddingAutoload'));
    assert.ok(!app.includes('ensureLocalEmbeddingReady'));
    assert.ok(!app.includes('RPHLocalEmbedding'));
});
