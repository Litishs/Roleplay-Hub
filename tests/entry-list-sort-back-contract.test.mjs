// entry-list sort-mode back-button contract (2027-01-01).
//
// Maintainer request: Back while sorting must not leave the page. If the
// order changed, a confirm dialog asks whether to keep the changes; if
// nothing changed, Back just exits sort mode. After leaving the page the
// sort mode resets, so re-entering never resumes sorting.
//
// The pure snapshot helpers live in src/modules/entry-list-sort.mjs (type
// island) and are behavior-tested here; the composable + panel wiring are
// source-locked.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { isSortOrderChanged, restoreSortSnapshot, takeSortSnapshot } from '../src/modules/entry-list-sort.mjs';

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), 'utf8').then(t => t.replace(/\r\n/g, '\n'));

test('snapshot helpers detect reorders and restore the original order', () => {
    const a = { name: 'a' }, b = { name: 'b' }, c = { name: 'c' };
    const list = [a, b, c];
    const snap = takeSortSnapshot(list);
    assert.deepEqual(snap, [a, b, c]);
    assert.notEqual(snap, list, 'snapshot is a copy');
    assert.equal(isSortOrderChanged(list, snap), false, 'unchanged list reports false');
    // Reorder in place (the drag engine splices the live list).
    list.splice(1, 0, list.pop());
    assert.equal(isSortOrderChanged(list, snap), true, 'reordered list reports true');
    // Discard restores the snapshot order (a fresh copy, same refs).
    list.splice(0, list.length, ...restoreSortSnapshot(snap));
    assert.deepEqual(list, [a, b, c]);
    assert.equal(isSortOrderChanged(list, snap), false, 'restored list reports false again');
    // No snapshot → never "changed" (no dialog before sort entry).
    assert.equal(isSortOrderChanged(list, null), false);
    assert.deepEqual(restoreSortSnapshot(null), []);
});

test('useEntryListSort enforces the sort-mode back rules', async () => {
    const src = await read('src/composables/useEntryListSort.mjs');
    // Sort mode registers a page-overlay probe so the hardware Back key is
    // consumed by sort mode before the nav stack leaves the page.
    assert.match(src, /registerPageOverlay\(\[/, 'registers a page-overlay probe');
    assert.match(src, /unregisterOverlay\(\)/, 'unregisters on unmount');
    // Back while sorting: stays, exits sort mode; if changed, confirm first.
    assert.match(src, /const requestExit = async \(\) => \{[\s\S]{0,180}if \(!active\.value\) return false;/, 'requestExit ignores Back outside sort mode');
    assert.match(src, /const requestExit = async \(\) => \{[\s\S]{0,400}if \(!changed\(\)\) \{[\s\S]{0,120}finish\(true\);[\s\S]{0,80}return true;/, 'unchanged order exits sort mode without a dialog');
    assert.match(src, /const requestExit = async \(\) => \{[\s\S]{0,700}showVueConfirmModal\([\s\S]{0,240}confirmLabel: '保留改动', cancelLabel: '放弃改动'/, 'changed order asks with labelled buttons');
    // Discard restores the snapshot and saves; keep leaves the live order.
    assert.match(src, /if \(!keep && snapshot\) \{[\s\S]{0,120}list\.value = restoreSortSnapshot\(snapshot\);[\s\S]{0,80}saveData\?\.\(\);/, 'discard restores the snapshot');
    assert.match(src, /const finish = \(keep\) => \{[\s\S]{0,400}snapshot = null;[\s\S]{0,120}active\.value = false;/, 'finish always resets the mode');
    // Leaving the view resets sort mode (re-entering never resumes sorting).
    assert.match(src, /watch\(currentView, \(next\) => \{[\s\S]{0,120}if \(active\.value && next !== view\) finish\(true\);/, 'view change resets sort mode');
    // The 完成 button keeps changes.
    assert.match(src, /const completeSort = \(\) => \{[\s\S]{0,80}finish\(true\);/, 'complete keeps changes');
});

test('all three entry-list panels route Back through sort-mode exit', async () => {
    for (const [file, complete] of [
        ['WorldInfoPanel.vue', 'completeWorldInfoSortMode'],
        ['PresetsPanel.vue', 'completePresetSortMode'],
        ['RegexPanel.vue', 'completeRegexSortMode'],
    ]) {
        const panel = await read(`src/components/views/${file}`);
        assert.match(panel, /@back="onHeaderBack"/, `${file}: header back routes through onHeaderBack`);
        assert.match(panel, /useEntryListSort\(\{[\s\S]{0,320}showVueConfirmModal: app\.showVueConfirmModal/, `${file}: passes the confirm modal`);
        assert.match(panel, new RegExp(`const onHeaderBack = \\(\\) => \\{[\\s\\S]{0,200}requestExit\\(\\);`), `${file}: Back exits sort mode first`);
        assert.match(panel, new RegExp(`@click="${complete}"`), `${file}: 完成 uses the shared complete path`);
        // Back in browse mode still lands on the shared goBack helper.
        assert.match(panel, /app\.goBack\?\.\(\);/, `${file}: falls back to goBack outside sort mode`);
    }
});