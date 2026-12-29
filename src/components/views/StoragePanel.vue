<template>
    <!-- Single root: data-page-view / page transition classes fall through
         from index.html (the panel-flash contract test pins single roots). -->
    <div ref="rootEl" class="management-view storage-page">
        <settings-page-header title="存储管理" @back="onHeaderBack">
            <template #icon>
                <!-- Same drive glyph as the settings entry row. -->
                <svg class="w-6 h-6 md:w-7 md:h-7 mr-2 text-primary-600" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
                        d="M22 12H2M5.45 5.11L2 12v6a2 2 0 002 2h16a2 2 0 002-2v-6l-3.45-6.89A2 2 0 0016.76 4H7.24a2 2 0 00-1.79 1.11zM6 16h.01M10 16h.01"></path>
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
                <!-- Overview / recycle bin / detail list swap as a drill-in
                     transition (2026-12-29 mobile UX): forward pushes slide
                     from the right, back pops from the left, and every landing
                     resets the page scroll to the top. -->
                <transition :name="drillTransition" mode="out-in">
                <!-- Overview (drills into the detail list; B2). -->
                <div v-if="!binOpen && !detail" key="overview" class="storage-subview">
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
                        <component
                            v-for="cat in storageOverview.categories" :key="cat.id"
                            :is="cat.id === 'chat' || cat.id === 'cards' || cat.id === 'bin' ? 'button' : 'div'"
                            type="button"
                            class="flex items-center gap-3 min-h-[52px] py-1.5 border-b border-gray-100 last:border-b-0 w-full text-left"
                            @click="cat.id === 'chat' ? openDetail({ kind: 'chats', filter: 'all' }) : (cat.id === 'cards' ? openDetail({ kind: 'cards', filter: 'all' }) : (cat.id === 'bin' ? openBin() : undefined))">
                            <span class="w-2.5 h-2.5 rounded-full flex-none" :class="categoryDotClass(cat.id)"></span>
                            <span class="flex-1 min-w-0">
                                <span class="block text-sm font-bold" :class="cat.muted ? 'text-gray-400' : 'text-gray-700'">{{ cat.name }}</span>
                                <small class="block text-[11px] text-gray-400 truncate">{{ cat.sub }}</small>
                            </span>
                            <span class="flex-none text-sm font-extrabold tabular-nums"
                                :class="cat.id === 'cache' || cat.id === 'bin' ? 'text-primary-600' : (cat.muted ? 'text-gray-400' : 'text-gray-700')">
                                {{ formatBytes(cat.bytes) }}
                            </span>
                            <!-- Drill-in affordance: only the rows that open a
                                 sub-view carry the chevron. -->
                            <svg v-if="cat.id === 'chat' || cat.id === 'cards' || cat.id === 'bin'"
                                class="flex-none w-4 h-4 text-gray-300" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 5l7 7-7 7"></path>
                            </svg>
                        </component>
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
                                <small v-if="sweep.preview" class="block text-[11px] text-primary-600 font-bold">
                                    {{ formatBytes(sweep.preview.freedBytes) }} · {{ sweep.preview.orphanCount }} 个文件
                                </small>
                            </span>
                            <button v-if="sweep.preview" type="button" :disabled="sweep.running"
                                class="flex-none min-h-[36px] px-3 rounded-lg bg-primary-600 text-white text-xs font-bold disabled:opacity-40"
                                @click="cleanUnreferencedMedia">清理</button>
                            <button v-else type="button" :disabled="sweep.running"
                                class="flex-none min-h-[36px] px-3 rounded-lg bg-gray-50 border border-gray-200 text-gray-600 text-xs font-bold disabled:opacity-40"
                                @click="checkUnreferencedMedia">{{ sweep.running ? '检查中…' : '检查' }}</button>
                        </div>
                        <div class="flex items-center gap-3 min-h-[48px] py-1.5 border-b border-gray-100">
                            <span class="flex-1 min-w-0">
                                <span class="block text-sm font-bold text-gray-700">网页缓存</span>
                                <small class="block text-[11px] text-gray-400">卡片远程图片与页面缓存，需要时会重新加载</small>
                            </span>
                            <button type="button" :disabled="clearingCache || !storageOverview.webCacheBytes"
                                class="flex-none min-h-[36px] px-3 rounded-lg bg-primary-600 text-white text-xs font-bold disabled:opacity-40"
                                @click="clearWebCache">{{ clearingCache ? '清理中…' : '清理' }}</button>
                        </div>
                        <div class="flex items-center gap-3 min-h-[48px] py-1.5">
                            <span class="flex-1 min-w-0">
                                <span class="block text-sm font-bold text-gray-700">数据库碎片</span>
                                <small class="block text-[11px] text-gray-400">删除数据留下的空隙，压缩不改动任何内容</small>
                            </span>
                            <button type="button" :disabled="compacting || !storageOverview.freelistBytes"
                                class="flex-none min-h-[36px] px-3 rounded-lg bg-primary-600 text-white text-xs font-bold disabled:opacity-40"
                                @click="compactDatabase">{{ compacting ? '压缩中…' : '压缩' }}</button>
                        </div>
                    </div>
                </section>

                <!-- Tidy-up suggestions (plan §3.3, the four aggregates). -->
                <section v-if="suggestions.length" class="settings-group-card p-4" aria-label="整理建议">
                    <div class="flex items-center justify-between mb-1">
                        <span class="text-sm font-extrabold text-gray-700">整理建议</span>
                        <span class="text-[10px] font-extrabold text-primary-600 bg-blue-50 rounded-full px-2 py-0.5">{{ suggestions.length }}</span>
                    </div>
                    <div class="flex flex-col">
                        <div v-for="suggestion in suggestions" :key="suggestion.id"
                            class="flex items-center gap-3 min-h-[52px] py-1.5 border-b border-gray-100 last:border-b-0">
                            <span class="flex-1 min-w-0">
                                <span class="block text-sm font-bold text-gray-700">{{ suggestion.title }}</span>
                                <small class="block text-[11px] text-gray-400">{{ suggestion.sub }}</small>
                            </span>
                            <button type="button"
                                class="flex-none min-h-[36px] px-3 rounded-full bg-blue-50 text-primary-600 text-xs font-bold"
                                @click="runSuggestion(suggestion)">{{ suggestion.action }}</button>
                        </div>
                    </div>
                </section>

                <!-- Top-3 chat ranking. -->
                <section v-if="ranking.length" class="settings-group-card p-4" aria-label="会话占用排行">
                    <div class="flex items-center justify-between mb-1">
                        <span class="text-sm font-extrabold text-gray-700">会话占用排行</span>
                        <button type="button" class="min-h-[36px] text-xs font-bold text-primary-600 inline-flex items-center"
                            @click="openDetail({ kind: 'chats', filter: 'all' })">
                            查看全部
                            <svg class="w-4 h-4" fill="none" stroke="currentColor" aria-hidden="true">
                                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 18l6-6-6-6"></path>
                            </svg>
                        </button>
                    </div>
                    <div class="flex flex-col">
                        <div v-for="(row, index) in ranking" :key="row.uuid"
                            class="flex items-center gap-3 min-h-[52px] py-1.5 border-b border-gray-100 last:border-b-0">
                            <span class="w-4 flex-none text-center text-xs font-extrabold text-gray-400">{{ index + 1 }}</span>
                            <span class="flex-1 min-w-0">
                                <span class="block text-sm font-bold text-gray-700 truncate">{{ row.orphan ? '残留会话 ' + row.uuid.slice(0, 8) : row.name }}</span>
                                <small class="block text-[11px] text-gray-400">{{ row.messages }} 条消息<template v-if="row.scopes > 1"> · {{ row.scopes }} 个分支</template></small>
                            </span>
                            <span class="flex-none text-sm font-extrabold text-gray-700 tabular-nums">{{ formatBytes(row.bytes) }}</span>
                        </div>
                    </div>
                </section>

                <p class="mt-1 text-center text-[11px] text-gray-400">统计只计算数据大小，不读取聊天内容。</p>
                </div>

                <!-- Recycle bin sub-view (B3). -->
                <div v-else-if="binOpen" key="bin" class="storage-subview">
                <storage-bin-list
                    :entries="bin.entries" :loading="bin.loading" :busy="bin.busy"
                    @close="closeBin"
                    @restore="restoreBinEntry"
                    @purge="askPurge"
                    @empty="askEmpty">
                </storage-bin-list>
                </div>

                <!-- Detail sub-view (per-category list with selection). -->
                <div v-else key="detail" class="storage-subview">
                <storage-detail-list
                    :kind="detail.kind"
                    :rows="detail.kind === 'cards' ? cardRows : chatRows"
                    :initial-filter="detail.filter"
                    :deleting="deleting"
                    @close="closeDetail"
                    @delete-uuids="deleteCharactersByUuids"
                    @delete-scope="deleteOrphanScope">
                </storage-detail-list>
                </div>
                </transition>
            </template>
        </div>
    </div>
</template>

<script>
import { computed, inject, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { registerPageOverlay } from "../../modules/page-overlay.mjs";
// Local registration: app-level global components do not resolve inside
// async view chunks (same as AboutPanel).
import SettingsPageHeader from "../common/SettingsPageHeader.vue";
import StorageDetailList from "./StorageDetailList.vue";
import StorageBinList from "./StorageBinList.vue";
import { useStorageManager } from "../../composables/useStorageManager.mjs";
import { formatBytes } from "../../modules/storage-stats.mjs";

export default {
    name: "StoragePanel",
    components: { SettingsPageHeader, StorageDetailList, StorageBinList },
    setup() {
        // Narrow context (AGENTS §2.3): not the whole appContext — the freeze
        // rule keeps new panels on scoped provides.
        const ctx = inject("storageContext") || {};
        const manager = useStorageManager(ctx);
        const {
            storageAvailable, storageStatsRaw, deviceBytes, storageLoading, storageStampText, storageError,
            storageOverview, chatRows, cardRows, ranking, suggestions,
            detail, openDetail, closeDetail, refreshStorageStats,
            sweep, checkUnreferencedMedia, cleanUnreferencedMedia,
            compacting, compactDatabase, clearingCache, clearWebCache,
            deleting, deleteCharactersByUuids, deleteOrphanScope,
            bin, binOpen, openBin, closeBin, restoreBinEntry, purgeBinEntries, goBack
        } = manager;

        onMounted(() => { refreshStorageStats(); });

        // Android back key: a drill-in sub-view closes before the page goes
        // back (2026-12-29 mobile UX — backing out of 回收站/明细 used to
        // jump straight to the settings root).
        let unregisterOverlay = () => {};
        onMounted(() => {
            unregisterOverlay = registerPageOverlay([
                () => binOpen.value || !!detail.value,
                () => { if (binOpen.value) closeBin(); else closeDetail(); }
            ]);
        });
        onBeforeUnmount(() => unregisterOverlay());

        // Drill-in direction + scroll reset: every sub-view lands at the top
        // of the page scroll (2026-12-29 device finding — entering 明细 kept
        // the overview's offset, and no swap had any motion at all).
        const rootEl = ref(null);
        const drillTransition = ref('st-push');
        watch([binOpen, detail], ([binNow, detailNow], [binBefore, detailBefore]) => {
            const wasSub = binBefore || detailBefore;
            const isSub = binNow || detailNow;
            drillTransition.value = wasSub && !isSub ? 'st-pop' : 'st-push';
            nextTick(() => {
                const el = rootEl.value;
                if (el) el.scrollTop = 0;
            });
        });

        const onHeaderBack = () => {
            if (binOpen.value) { closeBin(); return; }
            if (detail.value) { closeDetail(); return; }
            goBack();
        };

        const runSuggestion = (suggestion) => {
            if (suggestion.open) openDetail(suggestion.open);
            else if (suggestion.cache) checkUnreferencedMedia();
        };
        const askPurge = (entry) => {
            ctx.confirmAction?.(`彻底删除「${entry.title || '条目'}」？将永久删除并释放空间，之后无法恢复。`, () => purgeBinEntries([entry.id]));
        };
        const askEmpty = () => {
            ctx.confirmAction?.(`清空回收站？将永久删除 ${manager.bin.entries.length} 项，之后无法恢复。`, () => purgeBinEntries(null));
        };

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
            storageOverview, chatRows, cardRows, ranking, suggestions,
            detail, openDetail, closeDetail, refreshStorageStats, formatBytes,
            sweep, checkUnreferencedMedia, cleanUnreferencedMedia,
            compacting, compactDatabase, clearingCache, clearWebCache,
            deleting, deleteCharactersByUuids, deleteOrphanScope,
            bin, binOpen, openBin, closeBin, restoreBinEntry, askPurge, askEmpty,
            rootEl, drillTransition, onHeaderBack,
            runSuggestion,
            goBack: manager.goBack,
            deviceFreeLabel, deviceTotalLabel, minePercent, restPercent,
            visibleCategories, categoryPercent, categoryBarClass, categoryDotClass
        };
    }
};
</script>
