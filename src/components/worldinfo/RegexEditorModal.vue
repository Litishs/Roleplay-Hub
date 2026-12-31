<template>
        <transition name="rph-modal">
        <div v-if="showRegexEditor"
            class="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-2 md:p-3">
            <div
                class="bg-white rounded-2xl border border-gray-200 w-full max-w-lg flex flex-col shadow-2xl max-h-[94vh] overflow-hidden rph-modal-panel">
                <div
                    class="editor-modal-header">
                    <div class="flex items-center gap-3">
                        <div class="p-2 bg-primary-50 text-primary-600 rounded-lg">
                            <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
                                    d="M10 20l4-16m4 4l4 4-4 4M6 16l-4-4 4-4"></path>
                            </svg>
                        </div>
                        <div>
                            <h3 class="text-lg font-bold text-gray-800 leading-tight">{{ editingRegex.id !== undefined
                                ? '编辑正则脚本' : '新建正则脚本' }}</h3>
                            <p class="text-xs text-gray-500">匹配与替换规则</p>
                        </div>
                    </div>
                    <button @click="showRegexEditor = false"
                        class="modal-close-button">
                        <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
                                d="M6 18L18 6M6 6l12 12"></path>
                        </svg>
                    </button>
                </div>

                <div class="flex-1 overflow-y-auto custom-scrollbar p-6 space-y-6 bg-gray-50/30">
                    <!-- Name -->
                    <div>
                        <label class="block text-xs font-bold text-gray-600 uppercase tracking-wide mb-1.5">脚本名称</label>
                        <input v-model="editingRegex.data.name" type="text"
                            class="w-full bg-white border border-gray-200 rounded-xl px-4 py-2.5 text-gray-800 focus:ring-2 focus:ring-primary-500 focus:border-primary-500 focus:outline-none transition-all shadow-sm"
                            placeholder="例如：去除多余空行">
                    </div>
                    <div>
                        <label class="block text-xs font-bold text-gray-600 uppercase tracking-wide mb-1.5">作用范围</label>
                        <custom-select v-model="editingRegex.data.scope" :options="scopeOptions"
                            button-class="bg-white">
                        </custom-select>
                    </div>

                    <!-- Regex & Flags -->
                    <div class="grid grid-cols-4 gap-3">
                        <div class="col-span-3">
                            <label class="block text-xs font-bold text-gray-600 uppercase tracking-wide mb-1.5">正则表达式</label>
                            <div class="relative">
                                <span
                                    class="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 font-mono text-sm">/</span>
                                <input v-model="editingRegex.data.regex" type="text" spellcheck="false" autocapitalize="off"
                                    class="w-full bg-white border border-gray-200 rounded-xl pl-6 pr-4 py-2.5 text-gray-800 font-mono text-sm focus:ring-2 focus:ring-primary-500 focus:border-primary-500 focus:outline-none transition-all shadow-sm"
                                    placeholder="pattern">
                                <span
                                    class="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 font-mono text-sm">/</span>
                            </div>
                        </div>
                        <div class="col-span-1">
                            <label
                                class="block text-xs font-bold text-gray-600 uppercase tracking-wide mb-1.5">Flags</label>
                            <input v-model="editingRegex.data.flags" type="text"
                                class="w-full bg-white border border-gray-200 rounded-xl px-3 py-2.5 text-gray-800 font-mono text-sm focus:ring-2 focus:ring-primary-500 focus:border-primary-500 focus:outline-none transition-all shadow-sm text-center"
                                placeholder="gim">
                        </div>
                    </div>

                    <!-- Replacement -->
                    <div>
                        <label class="block text-xs font-bold text-gray-600 uppercase tracking-wide mb-1.5">替换内容</label>
                        <textarea v-model="editingRegex.data.replacement" rows="9"
                            class="w-full bg-white border border-gray-200 rounded-xl px-4 py-2.5 text-gray-800 font-mono text-sm focus:ring-2 focus:ring-primary-500 focus:border-primary-500 focus:outline-none transition-all shadow-sm resize-y min-h-[190px]"
                            placeholder="支持 $1, $2 等捕获组引用"></textarea>
                    </div>

                    <!-- Advanced Options Accordion -->
                    <!-- Motion plan P3: was a native <details> whose content popped instantly; the
                         button + settings-collapse grid folds it with the shared collapse recipe. -->
                    <div class="group border border-gray-200 rounded-xl bg-white shadow-sm overflow-hidden">
                        <button type="button" class="details-trigger flex items-center justify-between p-4 cursor-pointer bg-gray-50 hover:bg-gray-100 transition-colors select-none"
                            :aria-expanded="regexAdvancedOpen" @click="regexAdvancedOpen = !regexAdvancedOpen">
                            <span class="text-sm font-bold text-gray-700 flex items-center">
                                <svg class="w-4 h-4 mr-2 text-gray-500" fill="none" stroke="currentColor"
                                    viewBox="0 0 24 24">
                                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
                                        d="M12 6V4m0 2a2 2 0 100 4m0-4a2 2 0 110 4m-6 8a2 2 0 100-4m0 4a2 2 0 110-4m0 4v2m0-6V4m6 6v10m6-2a2 2 0 100-4m0 4a2 2 0 110-4m0 4v2m0-6V4">
                                    </path>
                                </svg>
                                高级选项 (生效位置、深度、模式)
                            </span>
                            <svg class="w-5 h-5 text-gray-400 transition-transform duration-300"
                                :class="{ 'rotate-180': regexAdvancedOpen }"
                                fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
                                    d="M19 9l-7 7-7-7"></path>
                            </svg>
                        </button>
                        <div class="settings-collapse" :class="{ 'is-open': regexAdvancedOpen }">
                        <div class="settings-collapse__inner">
                        <div class="settings-collapse__content p-5 border-t border-gray-200 space-y-5 bg-gray-50/30">
                            <!-- Placement -->
                            <div>
                                <label
                                    class="block text-xs font-bold text-gray-600 uppercase tracking-wide mb-2">生效位置</label>
                                <div class="flex gap-3">
                                    <label v-for="(label, val) in {1: '用户消息', 2: 'AI消息'}" :key="val"
                                        :class="['flex-1 flex items-center space-x-2 cursor-pointer p-2 rounded-xl border transition-all select-none shadow-sm active:scale-95',
                                                   editingRegex.data.placement && editingRegex.data.placement.includes(Number(val)) ? 'bg-primary-50 border-primary-200 text-primary-700' : 'bg-white border-gray-100 text-gray-600 hover:border-primary-200']">
                                        <input type="checkbox"
                                            :checked="editingRegex.data.placement && editingRegex.data.placement.includes(Number(val))"
                                            @change="togglePlacement(Number(val))" class="hidden">
                                        <div
                                            :class="['w-4 h-4 rounded flex items-center justify-center border transition-colors',
                                                     editingRegex.data.placement && editingRegex.data.placement.includes(Number(val)) ? 'bg-primary-600 border-primary-600' : 'bg-white border-gray-300']">
                                            <svg v-if="editingRegex.data.placement && editingRegex.data.placement.includes(Number(val))"
                                                class="w-3 h-3 text-white" fill="none" stroke="currentColor"
                                                viewBox="0 0 24 24">
                                                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="4"
                                                    d="M5 13l4 4L19 7"></path>
                                            </svg>
                                        </div>
                                        <span class="text-xs font-bold">{{ label }}</span>
                                    </label>
                                </div>
                            </div>

                            <!-- Mode -->
                            <div class="grid grid-cols-2 gap-3">
                                <label v-for="(label, key) in {markdownOnly: '仅用户可见', promptOnly: '仅AI可见'}"
                                    :key="key"
                                    :class="['flex items-center space-x-2 cursor-pointer p-2 rounded-xl border transition-all select-none shadow-sm active:scale-95',
                                               editingRegex.data[key] ? 'bg-primary-50 border-primary-200 text-primary-700' : 'bg-white border-gray-100 text-gray-600 hover:border-primary-200']">
                                    <input type="checkbox" v-model="editingRegex.data[key]"
                                        @change="$event.target.checked && (key === 'markdownOnly' ? (editingRegex.data.promptOnly = false) : (editingRegex.data.markdownOnly = false))"
                                        class="hidden">
                                    <div
                                        :class="['w-4 h-4 rounded flex items-center justify-center border transition-colors',
                                                 editingRegex.data[key] ? 'bg-primary-600 border-primary-600' : 'bg-white border-gray-300']">
                                        <svg v-if="editingRegex.data[key]" class="w-3 h-3 text-white" fill="none"
                                            stroke="currentColor" viewBox="0 0 24 24">
                                            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="4"
                                                d="M5 13l4 4L19 7"></path>
                                        </svg>
                                    </div>
                                    <span class="text-xs font-bold">{{ label }}</span>
                                </label>
                            </div>

                            <!-- Depth -->
                            <div class="grid grid-cols-2 gap-4 pt-2 border-t border-gray-200/50">
                                <div>
                                    <label
                                        class="block text-xs font-bold text-gray-600 uppercase tracking-wide mb-1.5">最小深度</label>
                                    <input type="number" inputmode="numeric" v-model.number="editingRegex.data.minDepth"
                                        class="w-full bg-white border border-gray-200 rounded-xl px-3 py-2 text-sm text-gray-800 focus:ring-4 focus:ring-primary-500/10 focus:border-primary-500 focus:outline-none transition-all shadow-sm"
                                        placeholder="无限制">
                                </div>
                                <div>
                                    <label
                                        class="block text-xs font-bold text-gray-600 uppercase tracking-wide mb-1.5">最大深度</label>
                                    <input type="number" inputmode="numeric" v-model.number="editingRegex.data.maxDepth"
                                        class="w-full bg-white border border-gray-200 rounded-xl px-3 py-2 text-sm text-gray-800 focus:ring-4 focus:ring-primary-500/10 focus:border-primary-500 focus:outline-none transition-all shadow-sm"
                                        placeholder="无限制">
                                </div>
                            </div>
                        </div>
                    </div>
                        </div>
                        </div>

                </div>

                <div
                    class="p-4 md:p-5 border-t border-gray-100 flex justify-end space-x-3 bg-gray-50/80 backdrop-blur-sm flex-shrink-0">
                    <!-- Rows no longer carry edit/delete buttons (entry-list redesign
                         2027-01-01): the editor owns delete. Close first so the
                         recycle-bin confirm never opens beneath this modal. -->
                    <button v-if="editingRegex.id !== undefined" type="button" @click="deleteEditingRegex"
                        class="mr-auto text-sm font-bold text-red-600 px-3 py-2 hit-expand [--hit-out:-4px]">删除脚本</button>
                    <button @click="showRegexEditor = false"
                            class="modal-secondary-button">取消</button>
                    <button @click="saveRegex"
                        class="modal-primary-button">
                        <svg class="w-4 h-4 mr-1.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 13l4 4L19 7">
                            </path>
                        </svg>
                        保存脚本
                    </button>
                </div>
            </div>
        </div>
        </transition>
</template>

<script>
import { inject, ref } from "vue";
import { RPHubCustomSelect as CustomSelect } from "../../modules/ui-select.mjs";
// Split from WorldInfoPanel.vue (2026-11-28, audit #9): this modal belongs
// to its own domain; all state and handlers still come from the shared
// app context, so behavior is unchanged.
export default {
  components: { CustomSelect },
  name: "RegexEditorModal",
  setup() {
    const ctx = inject("appContext");
    const app = ctx || {};
    // Motion plan P3: the advanced-options pane folds through the
    // settings-collapse grid instead of the native <details> pop.
    const regexAdvancedOpen = ref(false);
    // Modal delete (entry-list redesign, 2027-01-01): close the editor first
    // so the recycle-bin confirm never opens beneath this modal; deleteRegex
    // re-confirms on its own. editingRegex.id is the flat-array index.
    const deleteEditingRegex = () => {
      const id = app.editingRegex?.id;
      app.showRegexEditor.value = false;
      if (typeof id === "number") app.deleteRegex?.(id);
    };
    return { ...(ctx || {}), regexAdvancedOpen, deleteEditingRegex };
  }
};
</script>
