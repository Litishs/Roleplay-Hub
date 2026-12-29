// Storage page composable (storage-management line): owns the ledger state,
// the native channel access, the derived rows / ranking / suggestions, the
// detail sub-view and the cleanup + deletion orchestration. Self-contained
// state per AGENTS §2.3; the narrow context carries only what the page cannot
// get itself (roster ref, shared delete flow, save drain, toast, back nav).
//
// The native channel is resolved at call time — the page renders a
// native-only placeholder when the bridge lacks the new methods (browser dev
// without the smoke stub), and works in the app and under the smoke stub
// alike.
import { computed, reactive, ref } from 'vue';
import {
    buildCardRows,
    buildChatRanking,
    buildChatRows,
    buildStorageOverview,
    buildSuggestions
} from '../modules/storage-stats.mjs';
import { SCOPED_KEY_FAMILIES, scopedStorageKey } from '../modules/scoped-keys.mjs';
import { formatSweepPreview, formatSweepResult, normalizeSweepResult } from '../modules/media-sweep.mjs';
import { shapeBinEntries } from '../modules/recycle-bin-model.mjs';

const formatMb = (bytes) => (bytes / 1024 / 1024).toFixed(1) + ' MB';

export function useStorageManager(context) {
    const ctx = context || {};
    const plugin = () => window.Capacitor?.Plugins?.NativeStorage || null;
    const hasChannel = () => {
        const bridge = plugin();
        return !!(bridge && typeof bridge.storageStats === 'function' && typeof bridge.deviceStorage === 'function');
    };
    // The roster rides the provide as a raw ref — accept either shape.
    const characters = computed(() => {
        const source = ctx.characters;
        const list = source && typeof source === 'object' && 'value' in source
            ? source.value
            : (typeof ctx.getCharacters === 'function' ? ctx.getCharacters() : []);
        return Array.isArray(list) ? list : [];
    });

    const storageAvailable = ref(hasChannel());
    const storageStatsRaw = ref(null);
    const deviceBytes = ref(null);
    const storageLoading = ref(false);
    const storageStamp = ref('');
    const storageStampText = ref('');
    const storageError = ref('');
    const tickStamp = () => {
        if (!storageStamp.value) { storageStampText.value = ''; return; }
        const elapsed = Math.round((Date.now() - storageStamp.value) / 60000);
        storageStampText.value = elapsed < 1 ? '刚刚统计' : elapsed + ' 分钟前统计';
    };

    const storageOverview = computed(() => (storageStatsRaw.value ? buildStorageOverview(storageStatsRaw.value) : null));
    const chatRows = computed(() => buildChatRows(storageStatsRaw.value, characters.value));
    const cardRows = computed(() => buildCardRows(storageStatsRaw.value, characters.value));
    const ranking = computed(() => buildChatRanking(chatRows.value, 3));
    const suggestions = computed(() => buildSuggestions(chatRows.value, cardRows.value, storageOverview.value));

    // Detail list sub-view: which list is open and its filter. The selection
    // set lives in the list component; deletions come back via the callbacks
    // below so the authoritative delete flow stays the only road.
    const detail = ref(null);
    const openDetail = (open) => { detail.value = { kind: open.kind, filter: open.filter || 'all', sort: 'size' }; };
    const closeDetail = () => { detail.value = null; };

    /**
     * One ledger refresh: native stats + device bytes, each failure
     * tolerated (it leaves the previous value and an error note).
     */
    const refreshStorageStats = async () => {
        const bridge = plugin();
        if (!bridge || typeof bridge.storageStats !== 'function') {
            storageAvailable.value = false;
            return;
        }
        storageLoading.value = true;
        storageError.value = '';
        try {
            const [statsResult, deviceResult] = await Promise.allSettled([
                bridge.storageStats(),
                typeof bridge.deviceStorage === 'function' ? bridge.deviceStorage() : Promise.resolve(null)
            ]);
            if (statsResult.status === 'fulfilled') {
                const raw = statsResult.value;
                storageStatsRaw.value = typeof raw?.json === 'string' ? JSON.parse(raw.json) : (raw || null);
                storageStamp.value = Date.now();
                tickStamp();
            } else {
                storageError.value = '统计失败，请稍后重试';
            }
            if (deviceResult.status === 'fulfilled' && deviceResult.value) {
                deviceBytes.value = {
                    availableBytes: deviceResult.value.availableBytes || 0,
                    totalBytes: deviceResult.value.totalBytes || 0
                };
            }
        } finally {
            storageLoading.value = false;
        }
    };

    // ---- cleanup actions (the three cleanable-card rows) ----
    const sweep = reactive({ running: false, preview: null });
    const checkUnreferencedMedia = async () => {
        const bridge = plugin();
        if (!bridge || typeof bridge.mediaSweep !== 'function' || sweep.running) return;
        sweep.running = true;
        try {
            const preview = normalizeSweepResult(await bridge.mediaSweep({ dryRun: true }));
            // Zero plaintext: counters only, dry run rides its own action name
            // (same journal contract as the settings entry in app.mjs).
            globalThis.RPHRequestDiagnostics?.logStorageEvent?.('media_sweep_dryrun', { count: preview.orphanCount, bytes: preview.freedBytes });
            if (preview.orphanCount === 0) {
                sweep.preview = null;
                ctx.showToast?.('未发现可清理的未使用媒体', 'info');
            } else {
                sweep.preview = preview;
                ctx.showToast?.(formatSweepPreview(preview) + '，可执行清理', 'info');
            }
        } catch (error) {
            ctx.showToast?.('检查失败，请稍后重试', 'error');
        } finally {
            sweep.running = false;
        }
    };
    const cleanUnreferencedMedia = async () => {
        const bridge = plugin();
        if (!bridge || typeof bridge.mediaSweep !== 'function' || sweep.running || !sweep.preview) return;
        sweep.running = true;
        try {
            const result = normalizeSweepResult(await bridge.mediaSweep({ dryRun: false }));
            globalThis.RPHRequestDiagnostics?.logStorageEvent?.('media_sweep', { count: result.orphanCount, bytes: result.freedBytes });
            sweep.preview = null;
            ctx.showToast?.(formatSweepResult(result), 'success');
            await refreshStorageStats();
        } catch (error) {
            ctx.showToast?.('清理失败，请稍后重试', 'error');
        } finally {
            sweep.running = false;
        }
    };
    const compacting = ref(false);
    const compactDatabase = async () => {
        const bridge = plugin();
        if (!bridge || typeof bridge.compactDatabase !== 'function' || compacting.value) return;
        compacting.value = true;
        try {
            // In-flight chat saves must land before the vacuum touches the file.
            if (typeof ctx.flushPendingChatHistorySave === 'function') await ctx.flushPendingChatHistorySave();
            const result = await bridge.compactDatabase();
            globalThis.RPHRequestDiagnostics?.logStorageEvent?.('db_compact', { bytes: result.freedBytes || 0 });
            ctx.showToast?.(result.freedBytes > 0 ? `已压缩数据库，释放 ${formatMb(result.freedBytes)}` : '数据库已压缩', 'success');
            await refreshStorageStats();
        } catch (error) {
            ctx.showToast?.('压缩失败，请稍后重试', 'error');
        } finally {
            compacting.value = false;
        }
    };
    const clearingCache = ref(false);
    const clearWebCache = async () => {
        const bridge = plugin();
        if (!bridge || typeof bridge.clearAppCache !== 'function' || clearingCache.value) return;
        clearingCache.value = true;
        try {
            const result = await bridge.clearAppCache();
            globalThis.RPHRequestDiagnostics?.logStorageEvent?.('cache_clear', { bytes: result.freedBytes || 0 });
            ctx.showToast?.(result.freedBytes > 0 ? `已清理网页缓存，释放 ${formatMb(result.freedBytes)}` : '网页缓存已清理', 'success');
            await refreshStorageStats();
        } catch (error) {
            ctx.showToast?.('清理失败，请稍后重试', 'error');
        } finally {
            clearingCache.value = false;
        }
    };

    // ---- deletions from the storage page ----
    // Roster rows go through the SAME authoritative body as the roster's own
    // delete flows (useCardOperations.deleteCharactersByUuids). Orphan scopes
    // have no roster character: their cleanup composes the scoped-keys
    // registry (chatDelete + the six family keys), never a hand-made list.
    const deleting = ref(false);
    const deleteCharactersByUuids = async (uuids) => {
        if (deleting.value || !(uuids || []).length) return;
        if (typeof ctx.deleteCharactersByUuids !== 'function') return;
        deleting.value = true;
        try {
            ctx.deleteCharactersByUuids(uuids);
            await refreshStorageStats();
        } finally {
            deleting.value = false;
        }
    };
    const deleteOrphanScope = async (scopeId) => {
        const bridge = plugin();
        if (deleting.value || !bridge || !scopeId) return;
        deleting.value = true;
        try {
            if (typeof bridge.chatDelete === 'function') await bridge.chatDelete({ characterId: scopeId });
            await Promise.all(SCOPED_KEY_FAMILIES.map((family) => {
                const key = scopedStorageKey(family, scopeId);
                return typeof bridge.kvRemove === 'function' ? bridge.kvRemove({ key }) : Promise.resolve();
            }));
            globalThis.RPHRequestDiagnostics?.logStorageEvent?.('orphan_scope_delete', { scopes: 1 });
            ctx.showToast?.('已删除该会话的残留数据', 'success');
            await refreshStorageStats();
        } catch (error) {
            ctx.showToast?.('删除失败，请稍后重试', 'error');
        } finally {
            deleting.value = false;
        }
    };

    // ---- recycle bin (storage-management B3) ----
    // The page never writes bin payloads itself: list / restore / purge /
    // expire are native calls; a restored card head goes back through the
    // roster's single writer (restoreCharacterCard), a restored config item
    // splices the SAME container ref the delete flow spliced (the app's deep
    // watcher persists it), mirroring the sync-back the deletes do.
    const bin = reactive({ entries: [], loading: false, busy: false });
    const binOpen = ref(false);
    const loadBin = async () => {
        const bridge = plugin();
        if (!bridge || typeof bridge.recycleList !== 'function') return;
        bin.loading = true;
        try {
            // Expiry runs on every open (and at boot via the app side): the
            // page never shows a stale expired entry.
            if (typeof bridge.recycleExpire === 'function') await bridge.recycleExpire();
            const raw = await bridge.recycleList();
            const items = typeof raw?.json === 'string' ? JSON.parse(raw.json) : (raw?.items || []);
            bin.entries = shapeBinEntries(items);
        } catch (error) {
            bin.entries = [];
        } finally {
            bin.loading = false;
        }
    };
    const openBin = async () => {
        binOpen.value = true;
        await loadBin();
    };
    const closeBin = () => { binOpen.value = false; };

    // Config containers the page can splice back into, keyed by the locator
    // name the delete flows record. Every entry is the app's own ref — the
    // deep watcher persists the change, exactly like the deletes do.
    const containerList = (name) => {
        const source = ctx[name];
        const list = source && typeof source === 'object' && 'value' in source ? source.value : source;
        return Array.isArray(list) ? list : null;
    };
    // Rebuild the combined world view (global book + the on-screen
    // character's book) after a direct card/book write, so the panel and the
    // app's split watcher see one consistent surface.
    const resyncCombinedWorldInfo = () => {
        if (typeof ctx.getCombinedWorldInfo !== 'function') return;
        const raw = ctx.currentCharacterIndex;
        const index = raw && typeof raw === 'object' && 'value' in raw ? raw.value : raw;
        const char = typeof index === 'number' && index >= 0 ? characters.value[index] : null;
        if (char && ctx.worldInfo && 'value' in ctx.worldInfo) {
            ctx.worldInfo.value = ctx.getCombinedWorldInfo(char);
        }
    };
    const restoreConfigEntry = (spec) => {
        if (spec.container === 'characterUiTemplates') {
            // A character-scope UI template lives in the card; patch the
            // roster card and let the deep watcher persist it.
            const card = characters.value.find((char) => char && String(char.uuid) === String(spec.uuid));
            if (!card) throw new Error('container missing');
            if (!Array.isArray(card.uiTemplates)) card.uiTemplates = [];
            const at = Math.max(0, Math.min(Number.isFinite(spec.index) ? spec.index : card.uiTemplates.length, card.uiTemplates.length));
            card.uiTemplates.splice(at, 0, spec.item);
            return;
        }
        const list = containerList(spec.container);
        if (!list) throw new Error('container missing');
        const at = Math.max(0, Math.min(Number.isFinite(spec.index) ? spec.index : list.length, list.length));
        list.splice(at, 0, spec.item);
        if (spec.container === 'globalWorldInfo') {
            // Global entries were recorded from the COMBINED view (globals
            // come first), so the recorded index is a combined index. Splice
            // the combined list — the same edit surface the world-info panel
            // uses — and let the app's split watcher persist the global book.
            // Writing globalWorldInfo directly AND rebuilding the combined
            // view afterwards wrote the entry twice (2026-12-29 device
            // finding).
            const list = containerList('worldInfo');
            if (!list) throw new Error('container missing');
            const at = Math.max(0, Math.min(Number.isFinite(spec.index) ? spec.index : list.length, list.length));
            list.splice(at, 0, spec.item);
            return;
        }
        if (spec.container === 'worldInfo') {
            // World entries belong to a character (2026-12-29 device finding):
            // the live worldInfo ref mirrors whoever is on screen, so the
            // generic splice below landed entries in whatever book happened
            // to be bound at restore time and the mirror skip (current
            // character is -1 on this page) silently lost them. Restore to
            // the recorded owner instead; fall back to the on-screen book
            // only when the owner no longer exists.
            const roster = characters.value;
            const owner = spec.uuid ? roster.find((char) => char && String(char.uuid) === String(spec.uuid)) : null;
            const rawIndex = ctx.currentCharacterIndex;
            const currentIndex = rawIndex && typeof rawIndex === 'object' && 'value' in rawIndex ? rawIndex.value : rawIndex;
            const onScreen = typeof currentIndex === 'number' && currentIndex >= 0 ? roster[currentIndex] : null;
            if (owner) {
                if (!Array.isArray(owner.worldInfo)) owner.worldInfo = [];
                const at = Math.max(0, Math.min(Number.isFinite(spec.index) ? spec.index : owner.worldInfo.length, owner.worldInfo.length));
                owner.worldInfo.splice(at, 0, spec.item);
                if (onScreen && onScreen.uuid === owner.uuid) {
                    // The card is on screen: rebuild the combined view from
                    // the card + the global book instead of splicing the
                    // merged ref (its split watcher persists both books, and
                    // a blind splice could land in either).
                    resyncCombinedWorldInfo();
                }
                return;
            }
            if (onScreen) {
                // Best effort (plan §5 dangling-restore rule): keep the entry
                // reachable instead of dropping it into a ref nobody holds.
                ctx.showToast?.('原角色已删除，条目已恢复到当前角色的世界书', 'warning');
                if (!Array.isArray(onScreen.worldInfo)) onScreen.worldInfo = [];
                onScreen.worldInfo.push(spec.item);
                resyncCombinedWorldInfo();
                return;
            }
            throw new Error('container missing');
        }
    };

    const restoreBinEntry = async (entry) => {
        const bridge = plugin();
        if (!bridge || typeof bridge.recycleRestore !== 'function' || bin.busy) return;
        bin.busy = true;
        try {
            const result = await bridge.recycleRestore({ id: entry.id });
            const head = result && result.head ? JSON.parse(result.head) : null;
            if (entry.kind === 'card') {
                if (!head) {
                    ctx.showToast?.('快照缺少角色数据，无法恢复', 'error');
                    return;
                }
                const restored = typeof ctx.restoreCharacterCard === 'function' ? await ctx.restoreCharacterCard(head) : false;
                if (!restored) {
                    ctx.showToast?.('同名角色已存在，条目保留在回收站', 'warning');
                    return;
                }
            } else if (head) {
                restoreConfigEntry(head);
            } else {
                ctx.showToast?.('快照缺少数据，无法恢复', 'error');
                return;
            }
            globalThis.RPHRequestDiagnostics?.logStorageEvent?.('recycle_restore', { kind: entry.kind });
            ctx.showToast?.('已恢复「' + (entry.title || entry.kindLabel || '条目') + '」', 'success');
            await loadBin();
            await refreshStorageStats();
        } catch (error) {
            ctx.showToast?.('恢复失败，请稍后重试', 'error');
        } finally {
            bin.busy = false;
        }
    };

    const purgeBinEntries = async (ids) => {
        const bridge = plugin();
        if (!bridge || typeof bridge.recyclePurge !== 'function' || bin.busy) return;
        bin.busy = true;
        try {
            const result = await bridge.recyclePurge({ ids: ids || [], all: !ids });
            globalThis.RPHRequestDiagnostics?.logStorageEvent?.('recycle_purge', { count: result.count || 0 });
            ctx.showToast?.(ids && ids.length ? '已彻底删除' : '回收站已清空', 'success');
            // The purged entries' held media just lost its protector —
            // converge now that every reference is really gone.
            if (typeof bridge.mediaSweep === 'function') {
                try { await bridge.mediaSweep({ dryRun: false }); } catch { /* the next sweep converges */ }
            }
            await loadBin();
            await refreshStorageStats();
        } finally {
            bin.busy = false;
        }
    };

    return {
        storageAvailable,
        storageStatsRaw,
        deviceBytes,
        storageLoading,
        storageStampText,
        storageError,
        characters,
        storageOverview,
        chatRows,
        cardRows,
        ranking,
        suggestions,
        detail,
        openDetail,
        closeDetail,
        refreshStorageStats,
        sweep,
        checkUnreferencedMedia,
        cleanUnreferencedMedia,
        compacting,
        compactDatabase,
        clearingCache,
        clearWebCache,
        deleting,
        deleteCharactersByUuids,
        deleteOrphanScope,
        bin,
        binOpen,
        openBin,
        closeBin,
        loadBin,
        restoreBinEntry,
        purgeBinEntries,
        goBack: () => (typeof ctx.goBack === 'function' ? ctx.goBack() : undefined),
        showToast: (message, type, duration) => (typeof ctx.showToast === 'function' ? ctx.showToast(message, type, duration) : undefined)
    };
}
