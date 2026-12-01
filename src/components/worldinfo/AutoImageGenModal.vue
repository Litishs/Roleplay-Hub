<template>
        <transition name="rph-modal">
        <div v-if="showAutoImageGenModal"
            class="fixed inset-0 z-[90] flex items-center justify-center bg-black/50 backdrop-blur-sm p-4">
            <div
                class="bg-white rounded-2xl border border-gray-200 w-full max-w-md flex flex-col shadow-2xl transform transition-all scale-100 overflow-hidden rph-modal-panel">
                <div class="bg-gradient-to-r from-primary-50 to-blue-50 p-6 border-b border-gray-100">
                    <div class="flex items-center gap-3">
                        <div
                            class="w-10 h-10 rounded-full bg-primary-100 text-primary-600 flex items-center justify-center">
                            <svg class="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
                                    d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z">
                                </path>
                            </svg>
                        </div>
                        <h3 class="text-xl font-bold text-gray-900">自动生图</h3>
                    </div>
                </div>
                <div class="p-6 space-y-4">
                    <p class="text-gray-600 leading-relaxed text-center text-lg font-medium">是否为此角色卡开启 <span
                            class="font-bold text-primary-600">自动生图</span> 功能？</p>

                    <div class="bg-yellow-50 border border-yellow-200 rounded-xl p-4">
                        <div class="flex items-start mb-3">
                            <div class="flex-shrink-0">
                                <svg class="h-5 w-5 text-yellow-500 mt-0.5" viewBox="0 0 20 20" fill="currentColor">
                                    <path fill-rule="evenodd"
                                        d="M8.257 3.099c.765-1.36 2.722-1.36 3.486 0l5.58 9.92c.75 1.334-.213 2.98-1.742 2.98H4.42c-1.53 0-2.493-1.646-1.743-2.98l5.58-9.92zM11 13a1 1 0 11-2 0 1 1 0 012 0zm-1-8a1 1 0 00-1 1v3a1 1 0 002 0V6a1 1 0 00-1-1z"
                                        clip-rule="evenodd" />
                                </svg>
                            </div>
                            <h4 class="ml-2 text-sm font-bold text-yellow-800">注意事项</h4>
                        </div>
                        <ul class="list-disc list-outside ml-9 space-y-1.5 text-sm text-yellow-700">
                            <li>您可以在 “世界书 -> 自动生图” 手动管理此功能。</li>
                            <li>前往 “设置” 可以切换生图风格与比例。</li>
                        </ul>
                    </div>
                </div>
                <div class="bg-gray-50 p-4 flex justify-end gap-3 rounded-b-2xl border-t border-gray-100">
                    <button @click="setAutoImageGen(false)"
                        class="px-5 py-2.5 bg-white hover:bg-gray-50 text-gray-700 font-medium rounded-xl border border-gray-200 transition-all active:scale-95">
                        暂不开启
                    </button>
                    <button @click="setAutoImageGen(true)"
                        class="px-6 py-2.5 bg-primary-600 hover:bg-primary-700 text-white font-bold rounded-xl shadow-sm hover:shadow-md transition-all active:scale-95">
                        立即开启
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
  name: "AutoImageGenModal",
  setup() {
    const ctx = inject("appContext");
    return { ...(ctx || {}) };
  }
};
</script>
