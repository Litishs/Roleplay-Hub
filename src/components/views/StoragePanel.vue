<template>
    <!-- Single root: data-page-view / page transition classes fall through
         from index.html (the panel-flash contract test pins single roots). -->
    <div class="management-view storage-page">
        <settings-page-header title="存储空间" @back="goBack">
            <template #icon>
                <svg class="w-6 h-6 md:w-7 md:h-7 mr-2 text-primary-600" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
                        d="M4 7v10a2 2 0 002 2h12a2 2 0 002-2V9.5L14.5 4H6a2 2 0 00-2 2v1zm4 12v-6h8v6M8 4v5h6V4"></path>
                </svg>
            </template>
        </settings-page-header>

        <div class="settings-stack">
            <!-- Browser dev without the bridge stub: the ledger needs the
                 native plugin; say so instead of rendering empty numbers. -->
            <div v-if="!storageAvailable" class="settings-group-card p-6 text-center" data-testid="storage-placeholder">
                <p class="text-sm font-bold text-gray-700">此页面需要在手机应用中使用</p>
                <p class="mt-1 text-xs text-gray-400">存储统计与回收站依赖应用的原生存储，网页环境没有这块数据。</p>
            </div>

            <template v-else>
                <!-- Hero: logical total + device bar. -->
                <section class="settings-group-card p-4 storage-hero" aria-label="应用占用">
                    <div class="flex items-center justify-between">
                        <span class="text-xs font-bold text-gray-500">Roleplay Hub 占用</span>
                        <div class="flex items-center gap-2">
                            <span class="text-[11px] text-gray-400">{{ storageStampText }}</span>
                            <button type="button" aria-label="重新统计" :disabled="storageLoading"
                                class="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg text-gray-500 bg-gray-50 border border-gray-200 active:scale-95 transition-transform disabled:opacity-40"
                                @click="refreshStorageStats">
                                <svg class="w-4 h-4" :class="{ 'animate-spin': storageLoading }" fill="none" stroke="currentColor" aria-hidden="true">
                                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
                                        d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15"></path>
                                </svg>
                            </button>
                        </div>
                    </div>
                    <div v-if="storageOverview" class="mt-1 flex items-baseline">
                        <span class="text-4xl font-extrabold tracking-tight text-gray-800">{{ formatBytes(storageOverview.logicalBytes) }}</span>
                    </div>
                    <div v-else class="mt-2 h-10 rounded-lg bg-gray-100 animate-pulse"></div>
                    <div v-if="deviceBytes && deviceBytes.totalBytes > 0" class="mt-3">
                        <div class="h-2 rounded-full bg-gray-100 border border-gray-200 overflow-hidden flex">
                            <i class="block h-full bg-primary-600" :style="{ width: minePercent + '%' }"></i>
                            <i class="block h-full bg-gray-300 opacity-60" :style="{ width: restPercent + '%' }"></i>
                        </div>
                        <div class="mt-1.5 flex items-center justify-between text-[11px] text-gray-400">
                            <span>手机剩余 {{ deviceFreeLabel }}，本应用占其中 {{ formatBytes(storageOverview ? storageOverview.diskBytes : 0) }}</span>
                            <span>共 {{ deviceTotalLabel }}</span>
                        </div>
                    </div>
                    <p v-if="storageError" class="mt-2 text-xs text-red-500">{{ storageError }}</p>
                </section>

                <!-- Six-category bar + legend. -->
                <section v-if="storageOverview" class="settings-group-card p-4" aria-label="分类占用">
                    <div class="flex h-3.5 rounded-full overflow-hidden bg-gray-100" aria-hidden="true">
                        <i v-for="cat in visibleCategories" :key="cat.id" class="block h-full"
                            :class="categoryBarClass(cat.id)" :style="{ width: categoryPercent(cat) + '%' }"></i>
                    </div>
                    <div class="mt-1 flex flex-col">
                        <div v-for="cat in storageOverview.categories" :key="cat.id"
                            class="flex items-center gap-3 min-h-[52px] py-1.5 border-b border-gray-100 last:border-b-0">
                            <span class="w-2.5 h-2.5 rounded-full flex-none" :class="categoryDotClass(cat.id)"></span>
                            <span class="flex-1 min-w-0">
                                <span class="block text-sm font-bold" :class="cat.muted ? 'text-gray-400' : 'text-gray-700'">{{ cat.name }}</span>
                                <small class="block text-[11px] text-gray-400 truncate">{{ cat.sub }}</small>
                            </span>
                            <span class="flex-none text-sm font-extrabold tabular-nums"
                                :class="cat.id === 'cache' || cat.id === 'bin' ? 'text-primary-600' : (cat.muted ? 'text-gray-400' : 'text-gray-700')">
                                {{ formatBytes(cat.bytes) }}
                            </span>
                        </div>
                    </div>
                </section>

                <!-- Cleanable cache (B1: read-only figures; B2 adds actions). -->
                <section v-if="storageOverview" class="settings-group-card p-4" aria-label="可清理缓存">
                    <div class="flex items-center justify-between mb-1">
                        <span class="text-sm font-extrabold text-gray-700">可清理缓存</span>
                        <span class="text-xs font-bold text-gray-400 tabular-nums">{{ formatBytes(storageOverview.cacheBytes) }}</span>
                    </div>
                    <div class="flex flex-col">
                        <div class="flex items-center gap-3 min-h-[48px] py-1.5 border-b border-gray-100">
                            <span class="flex-1 min-w-0">
                                <span class="block text-sm font-bold text-gray-700">未引用媒体</span>
                                <small class="block text-[11px] text-gray-400">已不被任何角色或页面使用的图片文件</small>
                            </span>
                            <span class="flex-none text-xs text-gray-400">未检查</span>
                        </div>
                        <div class="flex items-center gap-3 min-h-[48px] py-1.5 border-b border-gray-100">
                            <span class="flex-1 min-w-0">
                                <span class="block text-sm font-bold text-gray-700">网页缓存</span>
                                <small class="block text-[11px] text-gray-400">卡片远程图片与页面缓存，需要时会重新加载</small>
                            </span>
                            <span class="flex-none text-sm font-extrabold text-gray-700 tabular-nums">{{ formatBytes(storageOverview.webCacheBytes) }}</span>
                        </div>
                        <div class="flex items-center gap-3 min-h-[48px] py-1.5">
                            <span class="flex-1 min-w-0">
                                <span class="block text-sm font-bold text-gray-700">数据库碎片</span>
                                <small class="block text-[11px] text-gray-400">删除数据留下的空隙，压缩不改动任何内容</small>
                            </span>
                            <span class="flex-none text-sm font-extrabold text-gray-700 tabular-nums">{{ formatBytes(storageOverview.freelistBytes) }}</span>
                        </div>
                    </div>
                </section>

                <p class="mt-1 text-center text-[11px] text-gray-400">统计只计算数据大小，不读取聊天内容。</p>
            </template>
        </div>
    </div>
</template>

<script>
import { computed, inject, onMounted } from "vue";
// Local registration: app-level global components do not resolve inside
// async view chunks (same as AboutPanel).
import SettingsPageHeader from "../common/SettingsPageHeader.vue";
import { useStorageManager } from "../../composables/useStorageManager.mjs";
import { formatBytes } from "../../modules/storage-stats.mjs";

export default {
    name: "StoragePanel",
    components: { SettingsPageHeader },
    setup() {
        // Narrow context (AGENTS §2.3): not the whole appContext — the freeze
        // rule keeps new panels on scoped provides.
        const ctx = inject("storageContext") || {};
        const manager = useStorageManager(ctx);
        const { storageAvailable, storageStatsRaw, deviceBytes, storageLoading, storageStampText, storageError, storageOverview, refreshStorageStats } = manager;

        onMounted(() => { refreshStorageStats(); });

        const deviceFreeLabel = computed(() => {
            if (!deviceBytes.value || !deviceBytes.value.totalBytes) return '';
            return formatBytes(deviceBytes.value.availableBytes);
        });
        const deviceTotalLabel = computed(() => {
            if (!deviceBytes.value || !deviceBytes.value.totalBytes) return '';
            return formatBytes(deviceBytes.value.totalBytes);
        });
        const minePercent = computed(() => {
            if (!deviceBytes.value || !deviceBytes.value.totalBytes || !storageOverview.value) return 0;
            return Math.min(100, Math.max(1.5, storageOverview.value.diskBytes / deviceBytes.value.totalBytes * 100));
        });
        const restPercent = computed(() => Math.max(0, 100 - minePercent.value));

        const visibleCategories = computed(() =>
            (storageOverview.value ? storageOverview.value.categories : []).filter((cat) => cat.bytes > 0));
        const categoryPercent = (cat) => {
            const total = storageOverview.value ? storageOverview.value.logicalBytes : 0;
            if (!total || !cat.bytes) return 0;
            return Math.max(1.5, cat.bytes / total * 100);
        };

        // Segment + dot palettes: blue family for content, gray for system,
        // red reserved for the bin (small-area semantic colour, AGENTS §2.7).
        const BAR_CLASSES = {
            chat: 'bg-blue-700',
            media: 'bg-blue-500',
            cards: 'bg-blue-300',
            cache: 'bg-gray-400',
            bin: 'bg-red-400',
            other: 'bg-gray-300'
        };
        const DOT_CLASSES = {
            chat: 'bg-blue-700',
            media: 'bg-blue-500',
            cards: 'bg-blue-300',
            cache: 'bg-gray-400',
            bin: 'bg-red-400',
            other: 'bg-gray-300'
        };
        const categoryBarClass = (id) => BAR_CLASSES[id] || 'bg-gray-300';
        const categoryDotClass = (id) => DOT_CLASSES[id] || 'bg-gray-300';

        return {
            storageAvailable, storageStatsRaw, deviceBytes, storageLoading, storageStampText, storageError,
            storageOverview, refreshStorageStats, formatBytes,
            goBack: manager.goBack,
            deviceFreeLabel, deviceTotalLabel, minePercent, restPercent,
            visibleCategories, categoryPercent, categoryBarClass, categoryDotClass
        };
    }
};
</script>
