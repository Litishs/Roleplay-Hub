<template>
        <transition name="rph-modal">
        <div v-if="showNoMemoryNeededModal"
            class="fixed inset-0 z-[80] flex items-center justify-center bg-black/50 backdrop-blur-sm p-4">
            <div
                class="bg-white rounded-xl border border-gray-200 w-full max-w-sm flex flex-col shadow-2xl transform transition-all scale-100 overflow-hidden rph-modal-panel">
                <div
                    class="bg-gradient-to-r from-primary-50 to-purple-50 p-6 flex flex-col items-center justify-center text-center border-b border-gray-100">
                    <div class="w-12 h-12 bg-white rounded-full flex items-center justify-center shadow-sm mb-3">
                        <svg class="w-6 h-6 text-primary-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 13l4 4L19 7">
                            </path>
                        </svg>
                    </div>
                    <h3 class="text-lg font-bold text-gray-900 mb-1">无需补录</h3>
                    <p class="text-sm text-gray-500">当前没有遗漏的记忆条目</p>
                </div>
                <div class="bg-gray-50 p-4 flex justify-center border-t border-gray-100">
                    <button @click="showNoMemoryNeededModal = false"
                        class="px-6 py-2 bg-primary-600 hover:bg-primary-700 text-white font-medium rounded-lg shadow-sm hover:shadow transition-all active:scale-95 w-full">
                        我知道了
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
  name: "NoMemoryNeededModal",
  setup() {
    const ctx = inject("appContext");
    return { ...(ctx || {}) };
  }
};
</script>
