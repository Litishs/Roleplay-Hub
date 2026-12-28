// M5-C1 contract: the three-tier detail selector (memory-detail-levels.mjs).
//
// Locks the tier table, the snap/apply/migrate behavior, the skeleton-window
// passthrough in the assembler, and the panel's three-item settings layout.
// The standard tier must equal the historical defaults byte-for-byte through
// the assembler (replay below) so migration is invisible to context shape.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
    DETAIL_LEVEL_VERSION,
    DETAIL_TIER_IDS,
    DETAIL_TIERS,
    DEFAULT_DETAIL_TIER,
    getDetailTier,
    snapDetailLevel,
    applyDetailTier,
    migrateDetailLevel
} from '../src/modules/memory-detail-levels.mjs';

test('tier table matches the plan §M5 initial values', () => {
    assert.equal(DETAIL_LEVEL_VERSION, 1);
    assert.deepEqual(DETAIL_TIER_IDS, ['lite', 'standard', 'verbose']);
    assert.deepEqual(DETAIL_TIERS.lite, { verbatimTurns: 4, batch: 8, skeletonTurns: 12 });
    // standard = the historical defaults (16 floors / 12-turn batches /
    // 30-turn skeleton window)
    assert.deepEqual(DETAIL_TIERS.standard, { verbatimTurns: 8, batch: 12, skeletonTurns: 30 });
    assert.deepEqual(DETAIL_TIERS.verbose, { verbatimTurns: 16, batch: 16, skeletonTurns: 48 });
    assert.equal(DEFAULT_DETAIL_TIER, 'standard');
});

test('snapDetailLevel maps legacy keepFloors onto the nearest tier (turns = floors/2)', () => {
    // table-driven: [keepFloors, expected tier]
    const cases = [
        [undefined, 'standard'],   // missing → default
        [0, 'standard'],           // invalid → default
        [-4, 'standard'],
        [8, 'lite'],               // 4 turns
        [10, 'lite'],              // 5 turns (boundary)
        [11, 'lite'],              // floor(11/2)=5 → still lite
        [12, 'standard'],          // 6 turns (boundary)
        [16, 'standard'],          // 8 turns — the historical default
        [24, 'standard'],          // 12 turns (boundary)
        [26, 'verbose'],           // 13 turns (boundary)
        [40, 'verbose']            // 20 turns — the historical max
    ];
    for (const [floors, expected] of cases) {
        assert.equal(snapDetailLevel(floors), expected, `keepFloors=${floors}`);
    }
});

test('applyDetailTier writes through to the raw scheduling values', () => {
    const settings = {};
    assert.equal(applyDetailTier(settings, 'lite'), 'lite');
    assert.equal(settings.keepFloors, 8);
    assert.equal(settings.summaryBatchSize, 8);
    assert.equal(settings.skeletonWindowTurns, 12);
    assert.equal(settings.detailLevel, 'lite');
    assert.equal(settings.detailLevelVersion, DETAIL_LEVEL_VERSION);

    applyDetailTier(settings, 'verbose');
    assert.equal(settings.keepFloors, 32);
    assert.equal(settings.summaryBatchSize, 16);
    assert.equal(settings.skeletonWindowTurns, 48);

    // unknown id falls back to the default tier, never throws
    assert.equal(applyDetailTier(settings, 'ultra'), 'standard');
    assert.equal(settings.keepFloors, 16);
    // null-safe
    assert.equal(applyDetailTier(null, 'lite'), 'standard');
});

test('getDetailTier falls back to standard for unknown ids', () => {
    assert.equal(getDetailTier('verbose'), DETAIL_TIERS.verbose);
    assert.equal(getDetailTier('nope'), DETAIL_TIERS.standard);
    assert.equal(getDetailTier(undefined), DETAIL_TIERS.standard);
});

test('migrateDetailLevel: legacy blob snaps once, migrated blob is untouched (idempotent)', () => {
    // legacy: no marker → snap from keepFloors=16 → standard, versioned
    const legacy = { keepFloors: 16, summaryBatchSize: 12 };
    const first = migrateDetailLevel(legacy);
    assert.equal(first.changed, true);
    assert.equal(first.tierId, 'standard');
    assert.equal(legacy.detailLevel, 'standard');
    assert.equal(legacy.detailLevelVersion, DETAIL_LEVEL_VERSION);
    assert.equal(legacy.skeletonWindowTurns, 30);

    // second run: idempotent no-op
    const second = migrateDetailLevel(legacy);
    assert.equal(second.changed, false);
    assert.equal(legacy.keepFloors, 16);

    // a user-custom value snaps onto its NEAREST tier, not the default
    const custom = { keepFloors: 32, summaryBatchSize: 20 };
    const third = migrateDetailLevel(custom);
    assert.equal(third.tierId, 'verbose');
    assert.equal(custom.keepFloors, 32); // verbose floors = 32, same value

    // an off-tier custom value still writes through (tier wins from now on)
    const odd = { keepFloors: 22, summaryBatchSize: 9 };
    const fourth = migrateDetailLevel(odd);
    assert.equal(fourth.tierId, 'standard');
    assert.equal(odd.keepFloors, 16);
    assert.equal(odd.summaryBatchSize, 12);

    // null-safe
    assert.equal(migrateDetailLevel(null).changed, false);
});

test('assembler: the skeleton recency window reads the tier-driven setting with the historical fallback', async () => {
    const assembly = await readFile(new URL('../src/composables/send-pipeline/message-assembly.mjs', import.meta.url), 'utf8');
    assert.match(assembly, /memorySettings\.skeletonWindowTurns/);
    assert.match(assembly, /skeletonWindowTurns = Number\(memorySettings\.skeletonWindowTurns\) > 0/);
    // the fallback keeps pre-tier callers (evaluation harnesses) on 30
    assert.match(assembly, /: SKELETON_WINDOW_TURNS;/);
});

test('replay: standard tier and a pre-tier settings blob assemble identically', async () => {
    // Assemble the same fixture twice — once with the pre-tier shape
    // ({enabled, keepFloors} only), once with the migrated standard shape
    // (skeletonWindowTurns written through). The skeleton block must be
    // byte-identical: migration is invisible to context shape.
    const { buildSkeletonBlock } = await import('../src/modules/story-skeleton.mjs');
    const { migrateDetailLevel } = await import('../src/modules/memory-detail-levels.mjs');
    const turns = Array.from({ length: 12 }, (_, i) => ({
        turn: i + 1,
        userText: `用户第${i + 1}轮的话，带着足够的细节让截断有区分度。`,
        assistantText: `回应第${i + 1}轮的开头句。中间填充。结尾句收束。`
    }));
    const preTier = buildSkeletonBlock({ turns: turns.slice(-30) });
    const settings = { enabled: true, keepFloors: 16, summaryBatchSize: 12 };
    migrateDetailLevel(settings);
    const postTier = buildSkeletonBlock({ turns: turns.slice(-settings.skeletonWindowTurns) });
    assert.equal(settings.skeletonWindowTurns, 30);
    assert.equal(postTier, preTier);
});

test('panel: the settings area collapses into three main items with an advanced fold', async () => {
    const panel = await readFile(new URL('../src/components/views/MemoryPanel.vue', import.meta.url), 'utf8');
    // main item 1: the tier selector
    assert.match(panel, /详细程度/);
    assert.match(panel, /applyMemoryDetailTier\(tier\.id\)/);
    // 2026-12-28 (capacity era): the context budget row left the panel —
    // capacity moved to the API page's model pool; the tier card is the main item.
    assert.ok(!panel.includes('上下文 Token 预算'), 'budget row removed from the memory panel');
    // advanced fold: provider/model stay editable (ruling 3), derived values read-only
    assert.match(panel, /showAdvancedMemorySettings/);
    assert.match(panel, /高级设置/);
    assert.match(panel, /当前档位参数（由详细程度决定）/);
    assert.match(panel, /memorySettings\.skeletonWindowTurns/);
    // the two raw sliders are gone from the panel
    assert.doesNotMatch(panel, /keepFloorsSlider/);
    assert.doesNotMatch(panel, /summaryBatchSizeSlider/);
    // app.mjs exposes the tier wiring
    const app = await readFile(new URL('../src/modules/app.mjs', import.meta.url), 'utf8');
    assert.match(app, /const applyMemoryDetailTier = \(tierId\) => applyDetailTier\(memorySettings, tierId\);/);
    assert.match(app, /memoryDetailTierOptions/);
});

test('loader: the migration runs right after the saved memory settings merge', async () => {
    const loader = await readFile(new URL('../src/composables/useDataLoader.mjs', import.meta.url), 'utf8');
    assert.match(loader, /import \{ migrateDetailLevel \} from '\.\.\/modules\/memory-detail-levels\.mjs';/);
    const mergeAt = loader.indexOf('Object.assign(memorySettings, savedMemorySettings)');
    const normalizeAt = loader.indexOf('normalizeMemorySettings();', mergeAt);
    const migrateAt = loader.indexOf('migrateDetailLevel(memorySettings);');
    assert.ok(mergeAt > -1 && normalizeAt > -1 && migrateAt > normalizeAt, 'merge → normalize → migrate order');
});

test('memory system defaults carry the three tier fields', async () => {
    const memoryState = await readFile(new URL('../src/composables/useMemorySystem.mjs', import.meta.url), 'utf8');
    assert.match(memoryState, /detailLevel: 'standard'/);
    assert.match(memoryState, /detailLevelVersion: 0/);
    assert.match(memoryState, /skeletonWindowTurns: 30/);
});
