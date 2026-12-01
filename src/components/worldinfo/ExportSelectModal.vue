<template>
        <transition name="rph-modal">
        <div v-if="showExportModal"
            class="fixed inset-0 z-[90] flex items-center justify-center bg-black/50 backdrop-blur-sm p-4">
            <div
                class="bg-white rounded-xl border border-gray-200 w-full max-w-lg flex flex-col shadow-2xl max-h-[80vh] overflow-hidden rph-modal-panel">
                <div
                    class="p-4 border-b border-gray-100 flex justify-between items-center bg-gray-50/80 backdrop-blur-sm flex-shrink-0">
                    <h3 class="text-lg font-bold text-gray-800">选择导出项目</h3>
                    <button @click="showExportModal = false"
                        class="text-gray-400 hover:text-gray-600 hover:bg-gray-100 p-1 rounded-full transition-all hit-expand [--hit-out:-8px]">
                        <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
                                d="M6 18L18 6M6 6l12 12"></path>
                        </svg>
                    </button>
                </div>

                <div class="p-2 border-b border-gray-100 flex justify-between items-center bg-white">
                    <button @click="selectAllExportItems"
                        class="px-3 py-1.5 text-xs font-bold text-primary-600 hover:bg-primary-50 rounded-lg transition-colors hit-expand [--hit-out:-4px]">全选</button>
                    <span class="text-xs text-gray-500">已选: {{ selectedExportIndices.size }}</span>
                    <button @click="deselectAllExportItems"
                        class="px-3 py-1.5 text-xs font-bold text-gray-500 hover:bg-gray-100 rounded-lg transition-colors hit-expand [--hit-out:-4px]">取消全选</button>
                </div>

                <div class="flex-1 overflow-y-auto custom-scrollbar p-2 space-y-2">
                    <div v-for="(item, index) in exportItems" :key="index" @click="toggleExportSelection(index)"
                        class="flex items-center p-4 rounded-lg border cursor-pointer transition-all select-none"
                        :class="selectedExportIndices.has(index) ? 'bg-primary-50 border-primary-200' : 'bg-white border-gray-200 hover:border-primary-300'">
                        <div class="flex-shrink-0 mr-4">
                            <div
                                :class="['w-6 h-6 rounded border flex items-center justify-center transition-colors',
                                         selectedExportIndices.has(index) ? 'bg-primary-600 border-primary-600' : 'bg-white border-gray-300']">
                                <svg v-if="selectedExportIndices.has(index)" class="w-4 h-4 text-white" fill="none"
                                    stroke="currentColor" viewBox="0 0 24 24">
                                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="3"
                                        d="M5 13l4 4L19 7"></path>
                                </svg>
                            </div>
                        </div>
                        <div class="flex-1 min-w-0">
                            <div class="font-medium text-gray-900 truncate text-base">{{ item.name || item.comment ||
                                '未命名' }}</div>
                        </div>
                    </div>
                </div>

                <div
                    class="p-4 border-t border-gray-100 flex justify-end space-x-3 bg-gray-50/80 backdrop-blur-sm flex-shrink-0">
                    <button @click="showExportModal = false"
                            class="modal-secondary-button">取消</button>
                    <button @click="confirmExport" :disabled="selectedExportIndices.size === 0"
                        class="px-6 py-2.5 bg-primary-600 hover:bg-primary-700 text-white rounded-xl transition-all shadow-md hover:shadow-lg font-bold text-sm active:scale-95 flex items-center disabled:opacity-50 disabled:cursor-not-allowed">
                        <svg class="w-4 h-4 mr-1.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
                                d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12"></path>
                        </svg>
                        导出选中 ({{ selectedExportIndices.size }})
                    </button>
                </div>
            </div>
        </div>
        </transition>
</template>

<script>
import { inject } from "vue";
// Split from WorldInfoPanel.vue (2026-11-28, audit #9): this modal belongs
// to its own domain; all state and handlers still come from the shared
// app context, so behavior is unchanged.
export default {
  name: "ExportSelectModal",
  setup() {
    const ctx = inject("appContext");
    return { ...(ctx || {}) };
  }
};
</script>
