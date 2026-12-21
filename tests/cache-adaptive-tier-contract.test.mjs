// M5-D2 contract: cache-adaptive tier downgrade.
//
// Locks the streak bookkeeping semantics (only "reported but zero" moves it),
// the three-streak downgrade decision with the one-step ladder, the ensure
// fill for stale blobs, and the wiring: chat usage carries the provider id,
// recordApiUsage folds the outcome, and the panel row binds the toggle.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
    CACHE_DOWNGRADE_STREAK,
    ensureCacheAdaptiveState,
    recordCacheOutcome,
    streakFor,
    downgradeTierFor,
    shouldDowngrade,
    resetProviderStreak
} from '../src/modules/cache-adaptive-tier.mjs';

test('streak constants and the tier ladder', () => {
    assert.equal(CACHE_DOWNGRADE_STREAK, 3);
    // one step toward lite; lite (and unknown) has nothing below
    assert.equal(downgradeTierFor('verbose'), 'standard');
    assert.equal(downgradeTierFor('standard'), 'lite');
    assert.equal(downgradeTierFor('lite'), null);
    assert.equal(downgradeTierFor('nonsense'), null);
});

test('recordCacheOutcome: only reported-zero moves the streak; a hit resets; disabled ignores', () => {
    const state = { streakByProvider: {}, lastNoticeAt: 0, enabled: true };
    // reported + zero → streak climbs
    assert.equal(recordCacheOutcome(state, 'p1', { reported: true, cacheReadTokens: 0 }), 'miss');
    assert.equal(streakFor(state, 'p1'), 1);
    assert.equal(recordCacheOutcome(state, 'p1', { reported: true, cacheReadTokens: 0 }), 'miss');
    assert.equal(streakFor(state, 'p1'), 2);
    // reported + positive → reset to 0
    assert.equal(recordCacheOutcome(state, 'p1', { reported: true, cacheReadTokens: 512 }), 'hit');
    assert.equal(streakFor(state, 'p1'), 0);
    // no usable numbers → untouched (providers without usage are invisible)
    assert.equal(recordCacheOutcome(state, 'p1', { reported: false, cacheReadTokens: 0 }), 'ignored');
    assert.equal(recordCacheOutcome(state, 'p1', { reported: true, cacheReadTokens: undefined }), 'ignored');
    assert.equal(recordCacheOutcome(state, 'p1', null), 'ignored');
    assert.equal(streakFor(state, 'p1'), 0);
    // a count the provider left empty is not a miss: Number(null) is 0, which
    // used to read as "reported zero" and move the streak
    assert.equal(recordCacheOutcome(state, 'p1', { reported: true, cacheReadTokens: null }), 'ignored');
    assert.equal(recordCacheOutcome(state, 'p1', { reported: true, cacheReadTokens: '' }), 'ignored');
    assert.equal(streakFor(state, 'p1'), 0);
    // missing provider id → ignored
    assert.equal(recordCacheOutcome(state, '', { reported: true, cacheReadTokens: 0 }), 'ignored');
    // feature off → ignored even on a clear miss
    const off = { streakByProvider: {}, lastNoticeAt: 0, enabled: false };
    assert.equal(recordCacheOutcome(off, 'p1', { reported: true, cacheReadTokens: 0 }), 'ignored');
    assert.equal(streakFor(off, 'p1'), 0);
});

test('shouldDowngrade: full streak + a tier below; never for lite or disabled', () => {
    const state = ensureCacheAdaptiveState({ cacheAdaptiveState: { streakByProvider: { p1: 3 }, lastNoticeAt: 0, enabled: true } });
    assert.equal(shouldDowngrade(state, 'p1', 'verbose'), 'standard');
    assert.equal(shouldDowngrade(state, 'p1', 'standard'), 'lite');
    // already at the bottom
    assert.equal(shouldDowngrade(state, 'p1', 'lite'), null);
    // short streak
    assert.equal(shouldDowngrade(state, 'p2', 'standard'), null);
    // disabled
    const off = ensureCacheAdaptiveState({ cacheAdaptiveState: { streakByProvider: { p1: 3 }, enabled: false } });
    assert.equal(shouldDowngrade(off, 'p1', 'standard'), null);
});

test('ensureCacheAdaptiveState fills stale blobs in place, keeps existing values', () => {
    const settings = {};
    const state = ensureCacheAdaptiveState(settings);
    assert.deepEqual(state, { streakByProvider: {}, lastNoticeAt: 0, enabled: true });
    // idempotent
    assert.equal(ensureCacheAdaptiveState(settings), state);
    // existing values survive
    const settings2 = { cacheAdaptiveState: { streakByProvider: { p1: 2 }, lastNoticeAt: 12345, enabled: false } };
    const state2 = ensureCacheAdaptiveState(settings2);
    assert.equal(state2.streakByProvider.p1, 2);
    assert.equal(state2.lastNoticeAt, 12345);
    assert.equal(state2.enabled, false);
    // malformed partial shapes get filled
    const settings3 = { cacheAdaptiveState: { enabled: true } };
    const state3 = ensureCacheAdaptiveState(settings3);
    assert.deepEqual(state3.streakByProvider, {});
    assert.equal(state3.lastNoticeAt, 0);
    // null-safe
    assert.equal(ensureCacheAdaptiveState(null), null);
});

test('resetProviderStreak: the restore path clears the streak so a manual tier stays', () => {
    const state = { streakByProvider: { p1: 3 }, lastNoticeAt: 0, enabled: true };
    resetProviderStreak(state, 'p1');
    assert.equal(streakFor(state, 'p1'), 0);
    assert.equal(shouldDowngrade(state, 'p1', 'standard'), null);
});

test('wiring: chat usage carries the provider id and recordApiUsage folds the outcome', async () => {
    const sender = await readFile(new URL('../src/composables/useMessageSender.mjs', import.meta.url), 'utf8');
    // the chat-type record meta carries the serving provider
    assert.match(sender, /providerId: chatProviderForRequest\?\.providerId \|\| ''/);
    // (arch slimming C3: the hook lives in useTokenUsage.mjs)
    const usage = await readFile(new URL('../src/composables/useTokenUsage.mjs', import.meta.url), 'utf8');
    // the hook gates on chat type + provider id, then decides and applies
    assert.match(usage, /meta\.type === 'chat'\) && meta\.providerId/);
    assert.match(usage, /recordCacheOutcome\(adaptiveState, meta\.providerId, normalized\)/);
    assert.match(usage, /shouldDowngrade\(adaptiveState, meta\.providerId, memorySettings\.detailLevel\)/);
    assert.match(usage, /applyDetailTier\(memorySettings, downgradeTier\)/);
    // the toast offers a one-tap restore
    assert.match(usage, /label: '改回上一档'/);
    // the module import block is complete
    for (const name of ['ensureCacheAdaptiveState', 'recordCacheOutcome', 'shouldDowngrade', 'resetProviderStreak', 'markDowngradeNoticed']) {
        assert.match(usage, new RegExp(`import \\{[^}]*\\b${name}\\b[^}]*\\} from '\\.\\./modules/cache-adaptive-tier\\.mjs'`));
    }
});

test('panel: the advanced row binds the toggle and shows the streak badge', async () => {
    const panel = await readFile(new URL('../src/components/views/MemoryPanel.vue', import.meta.url), 'utf8');
    assert.match(panel, /缓存自适应降档/);
    assert.match(panel, /v-model="settings\.cacheAdaptiveState\.enabled"/);
    assert.match(panel, /cacheAdaptiveStreak/);
    assert.match(panel, /连续 \{\{ cacheAdaptiveStreak \}\} 次未命中/);
    // settings defaults carry the state shape
    const state = await readFile(new URL('../src/composables/useSettingsState.mjs', import.meta.url), 'utf8');
    assert.match(state, /cacheAdaptiveState: \{ streakByProvider: \{\}, lastNoticeAt: 0, enabled: true \}/);
});
