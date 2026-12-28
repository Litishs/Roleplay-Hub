<template>
    <!-- Recycle bin sub-view of the storage page (storage-management B3).
         Single root; rows offer 恢复 (config + card kinds) and 彻底删除,
         the header offers 清空回收站. Confirm flows go through the app's
         shared confirmAction. -->
    <div>
        <div class="flex items-center gap-2 mb-2">
            <button type="button" class="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg text-gray-500 active:scale-95 transition-transform"
                aria-label="返回总览" @click="$emit('close')">
                <svg class="w-5 h-5" fill="none" stroke="currentColor" aria-hidden="true">
                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15 19l-7-7 7-7"></path>
                </svg>
            </button>
            <span class="text-base font-extrabold text-gray-800">回收站</span>
            <span class="ml-auto text-[11px] text-gray-400 tabular-nums" data-testid="bin-total">
                {{ entries.length ? entries.length + ' 项 · ' + formatBytes(totalBytes) : '' }}
            </span>
            <button v-if="entries.length" type="button"
                class="flex-none min-h-[36px] px-2 text-xs font-bold text-red-500"
                @click="$emit('empty')">清空回收站</button>
        </div>
        <p class="mb-2 text-[11px] text-gray-400">删除的内容保留 30 天，到期自动清除；彻底删除立即释放且无法恢复。</p>

        <div v-if="entries.length" class="rounded-xl border border-gray-200 bg-white overflow-hidden">
            <div v-for="entry in entries" :key="entry.id"
                class="flex items-center gap-3 min-h-[60px] px-3 py-2 border-b border-gray-100 last:border-b-0">
                <span class="flex-none w-9 h-9 rounded-lg bg-gray-50 border border-gray-200 inline-flex items-center justify-center text-[10px] font-extrabold text-gray-500">
                    {{ entry.kindLabel }}
                </span>
                <span class="flex-1 min-w-0">
                    <span class="flex items-baseline gap-2 min-w-0">
                        <b class="text-sm font-bold text-gray-700 truncate" data-testid="bin-entry-title">{{ entry.title || '未命名条目' }}</b>
                        <span class="flex-none text-[11px] font-bold tabular-nums"
                            :class="entry.expiringSoon ? 'text-red-500' : 'text-gray-400'">还剩 {{ entry.remainingDays }} 天</span>
                    </span>
                    <small class="block text-[11px] text-gray-400 truncate">
                        {{ entry.kindLabel }} · {{ formatBytes(entry.totalBytes) }}<template v-if="entry.heldMediaCount"> · 含 {{ entry.heldMediaCount }} 个媒体文件</template>
                    </small>
                </span>
                <button type="button" :disabled="busy"
                    class="flex-none min-h-[40px] px-3 rounded-full bg-blue-50 text-primary-600 text-xs font-bold disabled:opacity-40"
                    @click="$emit('restore', entry)">恢复</button>
                <button type="button" :disabled="busy" :aria-label="'彻底删除 ' + (entry.title || '条目')"
                    class="flex-none min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-full text-gray-400 active:scale-95 transition-transform disabled:opacity-40"
                    @click="$emit('purge', entry)">
                    <svg class="w-4 h-4" fill="none" stroke="currentColor" aria-hidden="true">
                        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
                            d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 100 2v3M4 7h16"></path>
                    </svg>
                </button>
            </div>
        </div>
        <div v-else-if="loading" class="rounded-xl border border-gray-200 bg-white px-4 py-8 text-center text-xs text-gray-400">
            正在读取回收站…
        </div>
        <div v-else class="rounded-xl border border-gray-200 bg-white px-4 py-10 text-center" data-testid="bin-empty">
            <p class="text-sm font-bold text-gray-600">回收站是空的</p>
            <p class="mt-1 text-xs text-gray-400">删除的会话、角色和设定会在这里保留 30 天。</p>
        </div>
    </div>
</template>

<script>
import { computed } from "vue";
import { formatBytes } from "../../modules/storage-stats.mjs";

export default {
    name: "StorageBinList",
    props: {
        entries: { type: Array, required: true },
        loading: { type: Boolean, default: false },
        busy: { type: Boolean, default: false }
    },
    emits: ["close", "restore", "purge", "empty"],
    setup(props) {
        const totalBytes = computed(() => props.entries.reduce((sum, entry) => sum + entry.totalBytes, 0));
        return { totalBytes, formatBytes };
    }
};
</script>
