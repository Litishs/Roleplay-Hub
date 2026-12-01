<template>
        <transition name="rph-modal">
        <div v-if="showImportPreview"
            class="fixed inset-0 z-[60] flex items-center justify-center bg-black/50 backdrop-blur-sm p-4">
            <!-- No backdrop click-to-close: dismissing here would silently discard the pending import. -->
            <div class="fixed inset-0"></div>
            <div class="compact-modal-panel rph-modal-panel">
                <div class="p-6">
                    <h3 class="text-lg font-bold text-gray-900 mb-4">{{ importPreview.title }}</h3>
                    <p class="text-sm text-gray-600 mb-4">导入前预览（共 {{ importPreview.totalCount }} 条）：</p>
                    <div class="rounded-lg border border-gray-200 divide-y divide-gray-100 text-sm mb-4">
                        <div class="flex items-center justify-between px-4 py-2.5">
                            <span class="text-gray-600">将导入</span>
                            <span class="font-semibold text-primary-700">{{ importPreview.newCount }}</span>
                        </div>
                        <div class="flex items-center justify-between px-4 py-2.5">
                            <span class="text-gray-600">检测到重复（跳过）</span>
                            <span class="font-semibold text-amber-600">{{ importPreview.duplicateCount }}</span>
                        </div>
                        <div v-if="importPreview.invalidCount > 0" class="flex items-center justify-between px-4 py-2.5">
                            <span class="text-gray-600">格式无效（跳过）</span>
                            <span class="font-semibold text-red-600">{{ importPreview.invalidCount }}</span>
                        </div>
                    </div>
                    <div class="flex gap-2">
                        <button @click="confirmImportPreview" type="button"
                            class="flex-1 inline-flex justify-center rounded-lg border border-transparent shadow-sm px-4 py-2 bg-primary-600 text-base font-medium text-white hover:bg-primary-700 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-primary-500 sm:text-sm transition-colors">
                            导入
                        </button>
                        <button @click="cancelImportPreview" type="button"
                            class="flex-1 inline-flex justify-center rounded-lg border border-gray-300 shadow-sm px-4 py-2 bg-white text-base font-medium text-gray-700 hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-primary-500 sm:text-sm transition-colors">
                            取消
                        </button>
                    </div>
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
  name: "ImportPreviewModal",
  setup() {
    const ctx = inject("appContext");
    return { ...(ctx || {}) };
  }
};
</script>
