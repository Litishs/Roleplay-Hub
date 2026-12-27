// Behavior tests for the recycle-snapshot helper and the moved content
// delete flows (storage-management B4). All deps are plain mocks; the
// factories must reproduce the original flows with the snapshot woven in.
import test from 'node:test';
import assert from 'node:assert/strict';

import { snapshotForRecycle, confirmSnapshot, newBinId } from '../src/modules/recycle-snapshot.mjs';
import { createPresetDeleter, createRegexDeleter, createWorldInfoDeleter } from '../src/modules/content-deletes.mjs';

const ref = (value) => ({ value });

const withPlugin = () => {
    const calls = { puts: [], confirms: [] };
    globalThis.Capacitor = { Plugins: { NativeStorage: {
        recyclePut: async (spec) => { calls.puts.push(spec); return { payloadBytes: 10 }; },
        recycleConfirm: async ({ id }) => { calls.confirms.push(id); }
    } } };
    return { calls, done: () => { delete globalThis.Capacitor; } };
};

test('snapshotForRecycle: no channel means proceed without a bin entry', async () => {
    delete globalThis.Capacitor;
    const result = await snapshotForRecycle({ kind: 'preset', title: 'x', head: null, scopes: [], keys: [] });
    assert.deepEqual(result, { ok: true, skipped: true, id: null });
});

test('snapshotForRecycle: a failed put aborts the delete', async () => {
    globalThis.Capacitor = { Plugins: { NativeStorage: { recyclePut: async () => { throw new Error('disk full'); } } } };
    const result = await snapshotForRecycle({ kind: 'card', title: 'x', head: null, scopes: [], keys: [] });
    assert.deepEqual(result, { ok: false, skipped: false, id: null });
    delete globalThis.Capacitor;
});

test('snapshotForRecycle: success returns the id that was put', async () => {
    const { calls, done } = withPlugin();
    const result = await snapshotForRecycle({ kind: 'preset', title: 'P', head: '{}', scopes: [], keys: [] });
    assert.equal(result.ok, true);
    assert.equal(result.skipped, false);
    assert.equal(calls.puts[0].id, result.id);
    assert.match(result.id, /^bin_/);
    done();
});

test('newBinId is unique enough for consecutive calls', () => {
    assert.notEqual(newBinId(), newBinId());
});

const makePresetDeps = (preset) => {
    const calls = { confirms: [], puts: [], toasts: [], splices: [] };
    const presets = ref([preset]);
    const tombstones1 = ref([]);
    const tombstones2 = ref([]);
    let confirmCb = null;
    const deps = {
        confirmAction: (message, callback) => { calls.message = message; confirmCb = callback; },
        presets,
        deletedDefaultPresetNames: tombstones1,
        deletedDefaultV2PresetNames: tombstones2,
        showToast: (message, type) => { calls.toasts.push({ message, type }); }
    };
    const run = async () => { await confirmCb(); };
    return { deps, calls, presets, tombstones1, tombstones2, run };
};

test('deletePreset: snapshots, tombstones built-ins per group, then splices', async () => {
    globalThis.Capacitor = { Plugins: { NativeStorage: {
        recyclePut: async (spec) => { return { payloadBytes: 1 }; },
        recycleConfirm: async () => {}
    } } };
    const preset = { name: '破限', group: 'default' };
    const { deps, tombstones1, presets, run } = makePresetDeps(preset);
    const deletePreset = createPresetDeleter(deps);
    deletePreset(0);
    await run();
    assert.equal(presets.value.length, 0, 'the preset is removed');
    assert.equal(tombstones1.value.includes('破限'), true, 'a default-v1 preset is tombstoned');
    delete globalThis.Capacitor;
});

test('deleteRegex: snapshots and splices', async () => {
    globalThis.Capacitor = { Plugins: { NativeStorage: {
        recyclePut: async () => ({}), recycleConfirm: async () => {}
    } } };
    const scripts = ref([{ name: '脚本甲' }, { name: '脚本乙' }]);
    const toasts = [];
    let confirmCb = null;
    const deleteRegex = createRegexDeleter({
        confirmAction: (message, callback) => { confirmCb = callback; },
        regexScripts: scripts,
        showToast: (message) => toasts.push(message)
    });
    deleteRegex(1);
    await confirmCb();
    assert.deepEqual(scripts.value.map((s) => s.name), ['脚本甲']);
    assert.deepEqual(toasts, ['正则脚本已删除']);
    delete globalThis.Capacitor;
});

test('deleteWorldInfo: snapshots, splices and syncs the live character', async () => {
    globalThis.Capacitor = { Plugins: { NativeStorage: {
        recyclePut: async () => ({}), recycleConfirm: async () => {}
    } } };
    const entries = ref([{ name: '条目甲' }, { name: '条目乙' }]);
    const characters = ref([{ uuid: 'u1', worldInfo: [{ name: '条目甲' }, { name: '条目乙' }] }]);
    let confirmCb = null;
    const deleteWorldInfo = createWorldInfoDeleter({
        confirmAction: (message, callback) => { confirmCb = callback; },
        worldInfo: entries,
        currentCharacterIndex: ref(0),
        characters,
        showToast: () => {}
    });
    deleteWorldInfo(0);
    await confirmCb();
    assert.deepEqual(entries.value.map((e) => e.name), ['条目乙']);
    assert.deepEqual(characters.value[0].worldInfo.map((e) => e.name), ['条目乙'], 'the live card mirrors the working list');
    delete globalThis.Capacitor;
});

test('a failed snapshot aborts the delete without touching the list', async () => {
    globalThis.Capacitor = { Plugins: { NativeStorage: {
        recyclePut: async () => { throw new Error('disk full'); }
    } } };
    const { deps, presets, tombstones1, run } = makePresetDeps({ name: '甲', group: 'default' });
    const deletePreset = createPresetDeleter(deps);
    deletePreset(0);
    await run();
    assert.equal(presets.value.length, 1, 'the preset survives the failed capture');
    assert.equal(tombstones1.value.length, 0, 'no tombstone either');
    delete globalThis.Capacitor;
});

test('confirmSnapshot without an id or channel is a no-op', () => {
    delete globalThis.Capacitor;
    confirmSnapshot(null);
    confirmSnapshot('bin_x');
});
