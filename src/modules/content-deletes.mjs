// content-deletes — the three storage-page-era delete flows that used to be
// closures inside app.mjs (storage-management B4): presets, regex scripts and
// world-info entries. Each factory receives its narrow dependency set and
// returns the SAME flow the app always ran — byte-for-byte mutation order,
// tombstones included — with two B4 integrations: the confirm copy now says
// the item goes to the recycle bin, and a recycle snapshot is captured before
// the splice (snapshot failure aborts the delete; 快照失败 = 不删除).
//
// The world-info flow mirrors the original sync-back into the live character
// (JSON clone), the preset flow keeps the built-in tombstone semantics, and
// the regex flow stays a plain splice. Restore reads the head record the
// snapshot stored ({ container, index, item }) and splices the same
// container ref on the storage page (see useStorageManager).

import { DEFAULT_PRESET_DEFINITIONS } from './default-presets.mjs';
import { DEFAULT_PRESET_V2_DEFINITIONS } from './default-presets-v2.mjs';
import { snapshotForRecycle, confirmSnapshot } from './recycle-snapshot.mjs';

const RECYCLE_COPY_SUFFIX = '将移入回收站，30 天内可恢复。';

/**
 * @param {Object} deps
 * @param {Function} deps.confirmAction
 * @param {Object} deps.presets Ref of the preset list.
 * @param {Object} deps.deletedDefaultPresetNames Ref array of tombstoned v1 names.
 * @param {Object} deps.deletedDefaultV2PresetNames Ref array of tombstoned v2 names.
 * @param {Function} deps.showToast
 * @returns {Function} deletePreset(index)
 */
export function createPresetDeleter({ confirmAction, presets, deletedDefaultPresetNames, deletedDefaultV2PresetNames, showToast }) {
    return (index) => {
        // Index guard (2026-12-29 device finding): a caller computing the
        // index from a failed findIndex passes -1, and splice(-1, 1) would
        // silently drop the LAST real preset with a null-head snapshot that
        // can never be restored.
        if (!Number.isInteger(index) || index < 0 || index >= presets.value.length) return;
        confirmAction(`确定要删除这个预设吗？${RECYCLE_COPY_SUFFIX}`, async () => {
            const preset = presets.value[index];
            const capture = await snapshotForRecycle({
                kind: 'preset',
                title: String(preset?.name || '预设'),
                head: preset ? JSON.stringify({ container: 'presets', index, item: JSON.parse(JSON.stringify(preset)) }) : null,
                scopes: [],
                keys: []
            });
            if (!capture.ok) {
                showToast('无法移入回收站，未删除', 'error');
                return;
            }
            if (preset) {
                // Built-in presets are tombstoned per group so startup seeding does
                // not resurrect them; 第二/第三人称 are functional presets and are
                // always rebuilt (never tombstoned).
                const isV2 = preset.group === 'default2';
                const defs = isV2 ? DEFAULT_PRESET_V2_DEFINITIONS : DEFAULT_PRESET_DEFINITIONS;
                const tombstones = isV2 ? deletedDefaultV2PresetNames.value : deletedDefaultPresetNames.value;
                const def = Array.isArray(defs) ? defs.find(d => d.name === preset.name) : null;
                if (def && !def.systemManaged && Array.isArray(tombstones) && !tombstones.includes(preset.name)) {
                    tombstones.push(preset.name);
                }
            }
            presets.value.splice(index, 1);
            showToast('预设已删除', 'success');
            confirmSnapshot(capture.id);
        });
    };
}

/**
 * @param {Object} deps
 * @param {Function} deps.confirmAction
 * @param {Object} deps.regexScripts Ref of the regex script list.
 * @param {Function} deps.showToast
 * @returns {Function} deleteRegex(index)
 */
export function createRegexDeleter({ confirmAction, regexScripts, showToast }) {
    return (index) => {
        // Index guard: see createPresetDeleter (2026-12-29 device finding).
        if (!Number.isInteger(index) || index < 0 || index >= regexScripts.value.length) return;
        confirmAction(`确定要删除这个正则脚本吗？${RECYCLE_COPY_SUFFIX}`, async () => {
            const script = regexScripts.value[index];
            const capture = await snapshotForRecycle({
                kind: 'regex',
                title: String(script?.name || '正则脚本'),
                head: script ? JSON.stringify({ container: 'regexScripts', index, item: JSON.parse(JSON.stringify(script)) }) : null,
                scopes: [],
                keys: []
            });
            if (!capture.ok) {
                showToast('无法移入回收站，未删除', 'error');
                return;
            }
            regexScripts.value.splice(index, 1);
            showToast('正则脚本已删除', 'success');
            confirmSnapshot(capture.id);
        });
    };
}

/**
 * @param {Object} deps
 * @param {Function} deps.confirmAction
 * @param {Object} deps.worldInfo Ref of the world-info list.
 * @param {Object} deps.currentCharacterIndex Ref number.
 * @param {Object} deps.characters Ref of the roster.
 * @param {Function} deps.showToast
 * @returns {Function} deleteWorldInfo(index)
 */
export function createWorldInfoDeleter({ confirmAction, worldInfo, currentCharacterIndex, characters, showToast }) {
    return (index) => {
        // Index guard: see createPresetDeleter (2026-12-29 device finding).
        if (!Number.isInteger(index) || index < 0 || index >= worldInfo.value.length) return;
        confirmAction(`确定要删除这个世界书条目吗？${RECYCLE_COPY_SUFFIX}`, async () => {
            const entry = worldInfo.value[index];
            // The live worldInfo ref is the COMBINED view (getCombinedWorldInfo):
            // the global book first, then the current character's book. Route
            // the snapshot to the book the entry actually belongs to — a
            // global entry has no owner card (2026-12-29 device finding), and
            // the character-book index is relative to the combined offset.
            const isGlobal = entry && entry.scope === 'global';
            const globalCount = worldInfo.value.filter(e => e && e.scope === 'global').length;
            const owner = !isGlobal && currentCharacterIndex.value >= 0 ? characters.value[currentCharacterIndex.value] : null;
            const capture = await snapshotForRecycle({
                kind: 'world',
                title: String(entry?.name || entry?.comment || '世界书条目'),
                head: entry ? JSON.stringify(isGlobal
                    ? { container: 'globalWorldInfo', index, item: JSON.parse(JSON.stringify(entry)) }
                    : { container: 'worldInfo', index: index - globalCount, uuid: owner ? String(owner.uuid || '') : '', item: JSON.parse(JSON.stringify(entry)) }) : null,
                scopes: [],
                keys: []
            });
            if (!capture.ok) {
                showToast('无法移入回收站，未删除', 'error');
                return;
            }
            worldInfo.value.splice(index, 1);
            if (currentCharacterIndex.value !== -1 && characters.value[currentCharacterIndex.value]) {
                // Mirror only the character's own section — the combined view
                // also holds the global book, which belongs to its own key.
                characters.value[currentCharacterIndex.value].worldInfo = JSON.parse(JSON.stringify(
                    worldInfo.value.filter(e => e && e.scope !== 'global')
                ));
            }
            showToast('世界书条目已删除', 'success');
            confirmSnapshot(capture.id);
        });
    };
}
