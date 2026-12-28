<template>
    <div class="settings-panel-content">
        <!-- 存储空间入口（存储管理线 B1）：settings 详情页，与关于页同构。
             独立入口行放在备份按钮之前，本面板其余内容不动。 -->
        <button type="button" @click="currentView = 'storage'"
            class="mb-3 w-full min-h-[52px] inline-flex items-center gap-3 px-4 py-2.5 rounded-xl bg-gray-50 border border-gray-200 text-left transition-colors">
            <span class="min-w-0 flex-1">
                <span class="block text-sm font-bold text-gray-700">存储空间</span>
                <span class="block text-[11px] text-gray-400">占用统计 · 清理 · 回收站</span>
            </span>
            <svg class="w-4 h-4 text-gray-400 flex-none" fill="none" stroke="currentColor" aria-hidden="true">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 18l6-6-6-6"></path>
            </svg>
        </button>
        <div class="grid grid-cols-2 gap-3">
            <!-- 导出在左、导入在右，两个按钮等宽一排。强调色用主色蓝（AGENTS §2.7：
                 操作按钮一律 bg-primary-600，不用绿色）。 -->
            <button type="button" @click="exportNativeBackup" :disabled="backupInProgress"
                class="min-h-[46px] inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-primary-600 hover:bg-primary-700 text-white text-sm font-bold disabled:opacity-50 disabled:cursor-not-allowed transition-colors">
                <svg class="w-5 h-5" fill="none" stroke="currentColor" aria-hidden="true"><use href="#icon-export"></use></svg>
                导出备份
            </button>
            <button type="button" @click="restoreNativeBackup" :disabled="backupInProgress"
                class="min-h-[46px] inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-primary-600 hover:bg-primary-700 text-white text-sm font-bold disabled:opacity-50 disabled:cursor-not-allowed transition-colors">
                <svg class="w-5 h-5" fill="none" stroke="currentColor" aria-hidden="true"><use href="#icon-import"></use></svg>
                导入备份
            </button>
        </div>
        <!-- 数据安全 P2-D：清理未使用媒体。仅原生构建有 media/ 目录；浏览器
             环境无此通道，入口直接隐藏。先 dryRun 预报「将释放约 X MB / N 个
             文件」，确认后正式执行并 toast 报数。 -->
        <button v-if="RPHStorageIsNative" type="button" @click="sweepUnusedMediaFromSettings" :disabled="backupInProgress || mediaSweepInProgress"
            class="mt-3 min-h-[46px] w-full inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-gray-50 hover:bg-gray-100 text-gray-600 text-sm font-bold border border-gray-200 disabled:opacity-50 disabled:cursor-not-allowed transition-colors">
            <svg class="w-5 h-5" fill="none" stroke="currentColor" aria-hidden="true">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
                    d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 100 2v3M4 7h16"></path>
            </svg>
            {{ mediaSweepInProgress ? '正在检查…' : '清理未使用媒体' }}
        </button>
    </div>
</template>

<script>
import { inject } from "vue";
export default {
    setup() {
        const ctx = inject("appContext");
        return ctx || {};
    }
};
</script>
