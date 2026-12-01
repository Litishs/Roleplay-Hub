<template>
        <transition name="rph-modal">
        <div v-if="showChatImportDialog"
            class="fixed inset-0 z-[60] flex items-center justify-center bg-black/50 backdrop-blur-sm p-4">
            <!-- No backdrop click-to-close: dismissing here would silently discard the parsed import file. -->
            <div class="fixed inset-0"></div>
            <div class="compact-modal-panel rph-modal-panel">
                <div class="p-6">
                    <h3 class="text-lg font-bold text-gray-900 mb-4">导入聊天记录</h3>
                    <p class="text-sm text-gray-600 mb-4">
                        将把 <span class="font-semibold text-gray-900">{{ chatImportDialog.validCount }}</span> 条聊天记录导入到角色
                        <span class="font-semibold text-gray-900">{{ chatImportDialog.characterName }}</span>。
                        <template v-if="chatImportDialog.totalCount > chatImportDialog.validCount">
                            其中 <span class="text-amber-600 font-semibold">{{ chatImportDialog.totalCount - chatImportDialog.validCount }}</span> 行因格式无效被跳过。
                        </template>
                    </p>
                    <div class="flex flex-col gap-2">
                        <button @click="confirmChatImportOverwrite" type="button"
                            class="w-full inline-flex justify-center rounded-lg border border-transparent shadow-sm px-4 py-2 bg-red-600 text-base font-medium text-white hover:bg-red-700 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-red-500 sm:text-sm transition-colors">
                            覆盖现有聊天记录
                        </button>
                        <button @click="confirmChatImportAppend" type="button"
                            class="w-full inline-flex justify-center rounded-lg border border-primary-300 shadow-sm px-4 py-2 bg-primary-50 text-base font-medium text-primary-700 hover:bg-primary-100 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-primary-500 sm:text-sm transition-colors">
                            追加到现有聊天记录
                        </button>
                        <button @click="cancelChatImport" type="button"
                            class="w-full inline-flex justify-center rounded-lg border border-gray-300 shadow-sm px-4 py-2 bg-white text-base font-medium text-gray-700 hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-primary-500 sm:text-sm transition-colors">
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
  name: "ChatImportConfirmModal",
  setup() {
    const ctx = inject("appContext");
    return { ...(ctx || {}) };
  }
};
</script>
