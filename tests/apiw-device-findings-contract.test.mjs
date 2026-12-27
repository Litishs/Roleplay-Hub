// Contract tests for the 2026-12-01 on-device findings (V2231A regression
// pass over v3.1.0..main). Each lock targets a defect that desktop CDP could
// not see or that only surfaced in persisted storage:
//   1. the chip long-press menu must portal to body (Android WebView clipped
//      the position:fixed menu into an offset sliver inside the scroller);
//   2. switching providers must reset the stale connection pill;
//   3. deleting a dynamic provider must not resurrect its key entry through
//      the outgoing-key sync;
//   4. the model picker must name dynamic providers and keep the primary
//      accent (no raw custom_dyn_N ids, no leftover teal chips).
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const read = (path) => readFile(new URL(path, import.meta.url), 'utf8');

const [pane, modal, providerConfig] = await Promise.all([
    // 2026-12-26: the provider rows (and their menu) live in the pane component.
    read('../src/components/api/ApiProviderPane.vue'),
    read('../src/components/common/ModalDialog.vue'),
    // The provider glue moved here in arch slimming C5.
    read('../src/composables/useProviderConfig.mjs'),
]);

test('the chip long-press menu renders through a body teleport', () => {
    const teleportStart = pane.indexOf('<teleport to="body">');
    const teleportEnd = pane.indexOf('</teleport>');
    assert.ok(teleportStart > -1 && teleportEnd > teleportStart,
        'the menu block must be wrapped in <teleport to="body">');
    const scoped = pane.slice(teleportStart, teleportEnd);
    assert.ok(scoped.includes('apiw-menu-backdrop'), 'the backdrop travels with the menu');
    assert.ok(scoped.includes('apiw-chip-menu'), 'the menu travels with the backdrop');
    // No un-ported copy may remain outside the teleport block.
    const outside = (pane.slice(0, teleportStart) + pane.slice(teleportEnd)).match(/class="apiw-chip-menu"/g);
    assert.equal(outside, null, 'the fixed menu must not exist outside the teleport');
});

test('selectApiProvider resets the stale connection status', () => {
    const fnStart = providerConfig.indexOf('const selectApiProvider = (provider) => {');
    assert.ok(fnStart > -1, 'selectApiProvider exists');
    const fnBody = providerConfig.slice(fnStart, fnStart + 900);
    assert.match(fnBody, /selectedApiProviderId\.value !== provider\.id[\s\S]*?apiStatus\.value = 'unknown';[\s\S]*?apiLatency\.value = 0;/,
        'the pill must drop the outgoing provider probe result when the id changes');
});

test('the outgoing-key sync refuses to write into deleted providers', () => {
    const fnStart = providerConfig.indexOf('const syncCurrentApiKeyToProvider = () => {');
    assert.ok(fnStart > -1, 'syncCurrentApiKeyToProvider exists');
    const fnBody = providerConfig.slice(fnStart, fnStart + 700);
    assert.match(fnBody, /!getApiProviderById\(providerId\) && !getCustomProviderById\(providerId\)/,
        'the sync must skip providers that no longer exist (removeProvider re-selection path)');
    const removeStart = providerConfig.indexOf('const removeProvider = (id) => {');
    const removeBody = providerConfig.slice(removeStart, removeStart + 2400);
    // 2026-12-26: the removed provider's slot on the list goes to the next
    // entry (the default only when nothing is left).
    const reselectAt = removeBody.indexOf('selectApiProvider(applyProviderNameOverride(next));');
    assert.ok(reselectAt > -1, 'removeProvider re-selects the next provider on the list');
    const afterReselect = removeBody.slice(reselectAt);
    assert.match(afterReselect, /delete settings\.apiProviderKeys\[id\];/,
        'removeProvider must sweep the id again after the re-selection sync');
});

test('the model picker names dynamic providers and drops the teal accent', () => {
    const fnStart = providerConfig.indexOf('const getProviderDisplayName = (id) => {');
    const fnBody = providerConfig.slice(fnStart, fnStart + 500);
    const custom2At = fnBody.indexOf("if (id === 'custom2') return '自定义2'");
    const dynamicAt = fnBody.indexOf('getCustomProviderById(id)');
    assert.ok(custom2At > -1 && dynamicAt > -1 && dynamicAt < custom2At,
        'dynamic provider names must resolve before the legacy 自定义2 fallback');
    assert.ok(!modal.includes('bg-teal-600'),
        'the provider filter chips must not keep the pre-material teal active state');
    assert.match(modal, /activeProviderTag === tag\.id\s*\?\s*'bg-primary-50 text-primary-700 border-primary-300/,
        'the provider chips active state matches the primary accent of the family row');
});
