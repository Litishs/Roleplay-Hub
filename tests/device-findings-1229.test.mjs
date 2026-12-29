// Device-test findings 2026-12-29 (debug.8 full-device session): regression
// coverage for the three confirmed defects plus the storage sub-view mobile
// UX rework.
//
// 1. Capacity upgrade banner: the loader surfaces legacy installs with
//    dedicated flags because the settings key-copy never carries the retired
//    budget fields; the banner must classify those installs as upgrades.
// 2. World recycle restore: the delete side records the owning character and
//    the restore side writes back to that card.
// 3. Deleters ignore out-of-range indexes instead of splice(-1, 1) dropping
//    the last real item with an unrestorable snapshot.
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { nextTick, ref } from 'vue';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { useCapacityUpgradeBanner } from '../src/composables/useCapacityUpgradeBanner.mjs';
import { createPresetDeleter, createRegexDeleter, createWorldInfoDeleter } from '../src/modules/content-deletes.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (path) => readFile(join(ROOT, path), 'utf8');
const refOf = (value) => ({ value });

const withPlugin = () => {
    const calls = { puts: [], confirms: [] };
    globalThis.Capacitor = { Plugins: { NativeStorage: {
        recyclePut: async (spec) => { calls.puts.push(spec); return { payloadBytes: 10 }; },
        recycleConfirm: async ({ id }) => { calls.confirms.push(id); }
    } } };
    return { calls, done: () => { delete globalThis.Capacitor; } };
};

// ---- 1. capacity upgrade banner ----

test('banner: a fresh install marks seen on first chat entry without showing', async () => {
    const settings = { contextCapacityUpgradeSeen: undefined };
    const currentView = ref('home');
    const banner = useCapacityUpgradeBanner({
        settings, currentView, getContextCapacity: () => ({ tokens: 262144, source: 'default' })
    });
    assert.equal(banner.upgradeBannerVisible.value, false, 'no banner while not in chat');
    currentView.value = 'chat';
    await nextTick();
    assert.equal(banner.upgradeBannerVisible.value, false, 'fresh installs never see the banner');
    assert.equal(settings.contextCapacityUpgradeSeen, true, 'seen is set to keep the check cheap');
});

test('banner: a legacy install flagged by the loader shows the banner exactly once', async () => {
    const settings = { contextCapacityLegacyInstall: true, contextCapacityLegacyManual: false };
    const currentView = ref('home');
    const banner = useCapacityUpgradeBanner({
        settings, currentView, getContextCapacity: () => ({ tokens: 1048576, source: 'auto' })
    });
    currentView.value = 'chat';
    await nextTick();
    assert.equal(banner.upgradeBannerVisible.value, true, 'upgrading installs see the banner');
    assert.equal(banner.upgradeBannerCapacityLabel.value, '1024K（自动探测）');
    assert.equal(banner.upgradeBannerManualNote.value, false);
    assert.equal(settings.contextCapacityUpgradeSeen, true, 'one-time flag is persisted');
    banner.dismissUpgradeBanner();
    currentView.value = 'home';
    await nextTick();
    currentView.value = 'chat';
    await nextTick();
    assert.equal(banner.upgradeBannerVisible.value, false, 'returning to chat never re-shows');
});

test('banner: legacy manual-budget users get the retired-knob note', async () => {
    const settings = { contextCapacityLegacyInstall: true, contextCapacityLegacyManual: true };
    const currentView = ref('home');
    const banner = useCapacityUpgradeBanner({
        settings, currentView, getContextCapacity: () => ({ tokens: 26624, source: 'default' })
    });
    currentView.value = 'chat';
    await nextTick();
    assert.equal(banner.upgradeBannerManualNote.value, true);
});

test('loader: saved legacy budget fields set the banner marker flags', async () => {
    const loader = await read('src/composables/useDataLoader.mjs');
    assert.ok(
        loader.includes('savedSettings.contextTokenBudget !== undefined'),
        'the marker is guarded by the legacy field presence on the saved blob'
    );
    assert.ok(
        loader.includes('settings.contextCapacityLegacyInstall = true'),
        'the loader surfaces the upgrade marker the banner reads'
    );
    assert.ok(
        loader.includes('settings.contextCapacityLegacyManual = savedSettings.contextTokenBudgetManual === true'),
        'the manual-note fact travels with the marker'
    );
    // The banner must not read the live legacy fields: they can never arrive
    // through the defaults-whitelist key copy.
    const banner = await read('src/composables/useCapacityUpgradeBanner.mjs');
    assert.ok(!/settings\.contextTokenBudget === undefined/.test(banner),
        'field-presence detection is gone from the banner');
    assert.ok(banner.includes('settings.contextCapacityLegacyInstall !== true'),
        'the banner classifies installs through the loader flag');
});

// ---- 2. world recycle restore ----

test('world delete records the owning character in the snapshot head', async () => {
    const { calls, done } = withPlugin();
    const worldInfo = refOf([{ comment: '演练条目', content: 'lore', enabled: true }]);
    const characters = refOf([{ uuid: 'card-1', name: '卡一', worldInfo: worldInfo.value }]);
    const deleteWorldInfo = createWorldInfoDeleter({
        confirmAction: (message, action) => action(),
        worldInfo,
        currentCharacterIndex: refOf(0),
        characters,
        showToast: () => {}
    });
    deleteWorldInfo(0);
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(worldInfo.value.length, 0, 'the entry is spliced from the live book');
    const head = JSON.parse(calls.puts[0].head);
    assert.equal(head.container, 'worldInfo');
    assert.equal(head.uuid, 'card-1', 'the owner travels with the snapshot');
    assert.deepEqual(head.item.comment, '演练条目');
    done();
});

test('world delete routes global entries to the global book without an owner', async () => {
    const { calls, done } = withPlugin();
    const worldInfo = { value: [
        { comment: '全局条目', content: 'g', enabled: true, scope: 'global' },
        { comment: '角色条目', content: 'c', enabled: true, scope: 'character' }
    ] };
    const characters = { value: [{ uuid: 'card-9', name: '卡九', worldInfo: [] }] };
    const deleteWorldInfo = createWorldInfoDeleter({
        confirmAction: (message, action) => action(),
        worldInfo,
        currentCharacterIndex: { value: 0 },
        characters,
        showToast: () => {}
    });
    deleteWorldInfo(0);
    await new Promise((resolve) => setTimeout(resolve, 20));
    const head = JSON.parse(calls.puts[0].head);
    assert.equal(head.container, 'globalWorldInfo', 'globals snapshot into the global book');
    assert.equal(head.uuid, undefined, 'globals carry no owner');
    assert.equal(head.index, 0, 'the combined offset equals the global offset');
    assert.equal(worldInfo.value.length, 1, 'the entry left the combined view');
    done();
});

test('world delete records the character-book-relative index for owned entries', async () => {
    const { calls, done } = withPlugin();
    const worldInfo = { value: [
        { comment: '全局条目', content: 'g', enabled: true, scope: 'global' },
        { comment: '甲', content: 'c1', enabled: true, scope: 'character' },
        { comment: '乙', content: 'c2', enabled: true, scope: 'character' }
    ] };
    const characters = { value: [{ uuid: 'card-9', name: '卡九', worldInfo: [] }] };
    const deleteWorldInfo = createWorldInfoDeleter({
        confirmAction: (message, action) => action(),
        worldInfo,
        currentCharacterIndex: { value: 0 },
        characters,
        showToast: () => {}
    });
    deleteWorldInfo(2);
    const head = JSON.parse(calls.puts[0].head);
    assert.equal(head.container, 'worldInfo');
    assert.equal(head.index, 1, 'the index is relative to the character book, not the combined view');
    assert.equal(head.uuid, 'card-9');
    assert.deepEqual(head.item.comment, '乙');
    done();
});

test('restore side writes a world entry back to the recorded owner', async () => {
    const manager = await read('src/composables/useStorageManager.mjs');
    assert.ok(
        manager.includes("roster.find((char) => char && String(char.uuid) === String(spec.uuid))"),
        'the restore resolves the recorded owner card'
    );
    assert.ok(
        manager.includes("onScreen && onScreen.uuid === owner.uuid"),
        'the live ref is spliced only when the owner is the character on screen'
    );
    assert.ok(
        manager.includes('原角色已删除，条目已恢复到当前角色的世界书'),
        'a dangling restore warns instead of silently dropping the entry'
    );
    assert.ok(
        manager.includes("container === 'globalWorldInfo'"),
        'global entries are recognized and restored through the combined view'
    );
    assert.ok(
        manager.includes('resyncCombinedWorldInfo()'),
        'owned-entry restores rebuild the combined view via the app combiner'
    );
    assert.ok(
        manager.includes('Writing globalWorldInfo directly AND rebuilding the combined'),
        'the double-write pitfall is documented where it was avoided'
    );
    // The delete side must record the owner for that path to exist.
    const deletes = await read('src/modules/content-deletes.mjs');
    assert.ok(
        deletes.includes('uuid: owner ? String(owner.uuid || \'\') : \'\''),
        'the world snapshot head carries the owner uuid'
    );
});

// ---- 3. deleter index guards ----

test('deleters ignore out-of-range indexes without snapshotting or splicing', async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
    const { calls, done } = withPlugin();

    const presets = refOf([{ name: 'P0' }, { name: 'P1' }]);
    const tombstones = refOf([]);
    const deletePreset = createPresetDeleter({
        confirmAction: (message, action) => action(),
        presets, deletedDefaultPresetNames: tombstones, deletedDefaultV2PresetNames: refOf([]),
        showToast: () => {}
    });
    const regexScripts = refOf([{ name: 'R0' }, { name: 'R1' }]);
    const deleteRegex = createRegexDeleter({
        confirmAction: (message, action) => action(),
        regexScripts, showToast: () => {}
    });
    const worldInfo = refOf([{ comment: 'W0' }]);
    const characters = refOf([{ uuid: 'c1', worldInfo: worldInfo.value }]);
    const deleteWorldInfo = createWorldInfoDeleter({
        confirmAction: (message, action) => action(),
        worldInfo, currentCharacterIndex: refOf(0), characters, showToast: () => {}
    });

    for (const [name, call] of [
        ['deletePreset(-1)', () => deletePreset(-1)],
        ['deletePreset(len)', () => deletePreset(2)],
        ['deleteRegex(-1)', () => deleteRegex(-1)],
        ['deleteRegex(len)', () => deleteRegex(2)],
        ['deleteWorldInfo(-1)', () => deleteWorldInfo(-1)],
        ['deleteWorldInfo(len)', () => deleteWorldInfo(1)]
    ]) {
        call();
        assert.equal(calls.puts.length, 0, `${name} must not snapshot`);
        assert.equal(calls.confirms.length, 0, `${name} must not confirm`);
    }
    assert.deepEqual(presets.value.map(p => p.name), ['P0', 'P1'], 'presets untouched');
    assert.deepEqual(regexScripts.value.map(r => r.name), ['R0', 'R1'], 'regex untouched');
    assert.equal(worldInfo.value.length, 1, 'world entries untouched');

    // A valid index still deletes normally.
    deleteRegex(1);
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(regexScripts.value.length, 1);
    assert.equal(calls.puts.length, 1);
    done();
});

test('the ui-template and character deleters carry the same guard', async () => {
    const uiState = await read('src/composables/useUiTemplateState.mjs');
    assert.ok(
        uiState.includes('index >= currentUiTemplates.value.length'),
        'deleteUiTemplate guards the index range'
    );
    const cardOps = await read('src/composables/useCardOperations.mjs');
    assert.ok(
        cardOps.includes('index >= characters.value.length'),
        'deleteCharacter guards the index range'
    );
    assert.ok(
        /deleteCharacter = \(index\) => \{\s*\n[^\n]*guard/s.test(cardOps.replace(/\r\n/g, '\n')) ||
        cardOps.includes('unrecoverable'),
        'the guard sits before the confirm, not after it'
    );
});

// ---- 4. storage sub-view mobile UX ----

test('the storage page sub-views claim the back key, land on top and slide', async () => {
    const panel = await read('src/components/views/StoragePanel.vue');
    assert.ok(
        panel.includes('registerPageOverlay'),
        'sub-views register a page-overlay probe so Back closes them first'
    );
    assert.ok(
        panel.includes('if (binOpen.value) closeBin(); else closeDetail();'),
        'the probe closes the newest layer'
    );
    assert.ok(
        panel.includes('el.scrollTop = 0'),
        'every sub-view landing resets the page scroll to the top'
    );
    assert.ok(
        panel.includes('<transition :name="drillTransition" mode="out-in">'),
        'the overview / bin / detail swap runs through a direction-aware transition'
    );
    assert.ok(
        panel.includes('drillTransition.value = wasSub && !isSub ? \'st-pop\' : \'st-push\';'),
        'forward pushes and back pops slide from opposite sides'
    );
    assert.ok(
        panel.includes('@back="onHeaderBack"'),
        'the header back button closes a sub-view before leaving the page'
    );
    const styles = await read('assets/css/styles.css');
    for (const cls of ['st-push-enter-active', 'st-push-leave-active', 'st-pop-enter-active', 'st-pop-leave-active']) {
        assert.ok(styles.includes(`.${cls}`), `styles.css defines ${cls}`);
    }
});

test('every view that renders isDefaultAvatar imports it from utils (no setup ReferenceError)', async () => {
    // 2026-12-29: CharacterPanel referenced the bare name without an import —
    // the setup threw and 角色卡管理 black-screened.
    for (const file of [
        'src/components/views/CharacterPanel.vue',
        'src/components/chat/ConversationList.vue',
        'src/components/chat/CharacterInfo.vue',
        'src/components/chat/MessageList.vue',
        'src/components/worldinfo/CharacterEditorModal.vue'
    ]) {
        const source = await read(file);
        if (!source.includes('isDefaultAvatar')) continue;
        assert.match(source, /import \{[^}]*isDefaultAvatar[^}]*\} from ["'][^"']*modules\/utils\.mjs["']/,
            `${file} must import isDefaultAvatar from modules/utils.mjs`);
    }
});
