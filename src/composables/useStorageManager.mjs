// Storage page composable (storage-management line, B1): owns the ledger
// state, the native channel access and the refresh/cleanup orchestration.
// Self-contained state per AGENTS §2.3; the narrow context carries only what
// the page cannot get itself (roster access, shared flows, toast).
//
// The native channel is resolved at call time — the page renders a
// native-only placeholder when the bridge lacks the new methods (browser dev
// without the smoke stub), and works in the app and under the smoke stub
// alike.
import { computed, ref } from 'vue';
import { buildStorageOverview } from '../modules/storage-stats.mjs';

export function useStorageManager(context) {
    const ctx = context || {};
    const plugin = () => window.Capacitor?.Plugins?.NativeStorage || null;
    const hasChannel = () => {
        const bridge = plugin();
        return !!(bridge && typeof bridge.storageStats === 'function' && typeof bridge.deviceStorage === 'function');
    };

    const storageAvailable = ref(hasChannel());
    const storageStatsRaw = ref(null);
    const deviceBytes = ref(null);
    const storageLoading = ref(false);
    const storageStamp = ref('');
    const storageError = ref('');

    let stampTimer = null;
    const stampLabel = () => {
        if (!storageStamp.value) return '';
        const elapsed = Math.round((Date.now() - storageStamp.value) / 60000);
        return elapsed < 1 ? '刚刚统计' : elapsed + ' 分钟前统计';
    };
    const storageStampText = ref('');
    const tickStamp = () => { storageStampText.value = stampLabel(); };

    const storageOverview = computed(() => (storageStatsRaw.value ? buildStorageOverview(storageStatsRaw.value) : null));

    /**
     * One ledger refresh: native stats + device bytes in parallel, both
     * failures tolerated (each leaves its previous value and an error note).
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
            clearTimeout(stampTimer);
            stampTimer = setTimeout(tickStamp, 60000);
        }
    };

    return {
        storageAvailable,
        storageStatsRaw,
        deviceBytes,
        storageLoading,
        storageStampText,
        storageError,
        storageOverview,
        refreshStorageStats,
        // Pass-throughs the page template needs from the app (narrow context).
        goBack: () => (typeof ctx.goBack === 'function' ? ctx.goBack() : undefined),
        getCharacters: () => (typeof ctx.getCharacters === 'function' ? ctx.getCharacters() : []),
        showToast: (message, type, duration) => (typeof ctx.showToast === 'function' ? ctx.showToast(message, type, duration) : undefined)
    };
}
