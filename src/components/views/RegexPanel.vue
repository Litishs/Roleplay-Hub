<template>
            <div v-if="currentView === 'regex' || pageOriginHold.includes('regex')" class="management-view">
                <settings-page-header title="正则" @back="goBack">
                    <template #icon>
                        <svg class="w-6 h-6 md:w-7 md:h-7 mr-2 text-primary-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M10 20l4-16m4 4l4 4-4 4M6 16l-4-4 4-4"></path>
                        </svg>
                    </template>
                    <button @click="openExportModal('regex')" class="settings-icon-button" title="导出">
                        <svg class="w-5 h-5" fill="none" stroke="currentColor"><use href="#icon-export"></use></svg>
                    </button>
                    <label class="settings-icon-button cursor-pointer" title="导入">
                        <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><use href="#icon-import"></use></svg>
                        <input type="file" accept=".json" @change="importRegex" class="hidden">
                    </label>
                    <button @click="createRegex" class="settings-icon-button" title="新建脚本">
                        <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 4v16m8-8H4"></path>
                        </svg>
                    </button>
                </settings-page-header>
                <div class="flex flex-wrap items-center gap-2 mb-4">
                    <span class="text-xs font-medium text-gray-500">美化模板（仅显示层，一键添加为全局正则）：</span>
                    <button v-for="pack in regexStylePacks" :key="pack.id" type="button"
                        @click="applyRegexStylePack(pack.id)"
                        class="px-3 py-1.5 rounded-lg border border-primary-200 bg-primary-50/60 text-primary-700 text-xs font-bold hover:bg-primary-100 transition-colors hit-expand [--hit-out:-4px]">
                        {{ pack.label }}
                    </button>
                </div>
                <div id="regex-list" class="grid grid-cols-1 gap-4">
                    <div v-if="regexScripts.length === 0"
                        class="flex flex-col items-center justify-center py-12 text-gray-400">
                        <svg class="w-12 h-12 mb-3 opacity-20" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="1.5"
                                d="M4 7.5h16M7.5 3v9m9 0v9M4 16.5h16"></path>
                        </svg>
                        <p class="text-sm font-medium">暂无正则脚本</p>
                        <p class="mt-1 text-xs">点击右上角「新建」添加，或从上方美化模板一键添加。</p>
                    </div>
                    <div v-for="(script, index) in regexScripts" :key="script.name + index"
                        class="management-item-card bg-white p-4 rounded-xl border border-gray-200 shadow-sm hover:shadow-md transition-all flex justify-between items-center group">
                        <div class="management-item-name flex-1 min-w-0 mr-4 flex items-center">
                            <!-- 移动端排序：▲ 独占名称行首（拖拽在触屏上与滚动冲突，
                                 2026-12-06 真机反馈；▼ 落在控件行首），桌面 ≥640px 保留拖拽把手 -->
                            <button type="button" @click.stop="moveRegexScript(index, -1)" :disabled="index === 0"
                                class="hit-expand [--hit-out:-4px] mr-1 flex-shrink-0 p-0.5 text-gray-400 hover:text-primary-600 active:text-primary-700 disabled:opacity-30 md:hidden" title="上移">
                                <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 15l7-7 7 7"></path>
                                </svg>
                            </button>
                            <div class="cursor-move hidden md:block text-gray-400 mr-3 hover:text-gray-600" title="拖动排序">
                                <svg class="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
                                        d="M4 8h16M4 16h16"></path>
                                </svg>
                            </div>
                            <div class="min-w-0">
                                <div class="flex items-center gap-2">
                                    <h3 class="font-bold text-gray-800 truncate">{{ script.name }}</h3>
                                    <span class="hidden md:inline-flex text-[10px] px-2 py-0.5 rounded-full border flex-shrink-0"
                                        :class="script.scope === 'global' ? 'bg-purple-50 text-purple-700 border-purple-200' : 'bg-yellow-50 text-yellow-700 border-yellow-200'">
                                        {{ script.scope === 'global' ? '全局' : '绑定' }}
                                    </span>
                                </div>
                            </div>
                        </div>
                        <div class="management-item-controls flex items-center space-x-4 flex-shrink-0">
                            <!-- ▼ 与 ▲ 上下对齐，同在卡片左缘（mr-auto 在右对齐的
                                 控件行里把它钉回左缘，其余控件靠右） -->
                            <button type="button" @click.stop="moveRegexScript(index, 1)" :disabled="index === regexScripts.length - 1"
                                class="hit-expand [--hit-out:-4px] mr-auto flex-shrink-0 p-0.5 text-gray-400 hover:text-primary-600 active:text-primary-700 disabled:opacity-30 md:hidden" title="下移">
                                <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 9l-7 7-7-7"></path>
                                </svg>
                            </button>
                            <label class="relative inline-flex items-center cursor-pointer">
                                <input type="checkbox" v-model="script.enabled" class="settings-toggle-input sr-only" :true-value="true"
                                    :false-value="false">
                                <div class="settings-toggle"></div>
                            </label>
                            <div class="flex space-x-2 border-l border-gray-200 pl-4">
                                <button @click="editRegex(index)"
                                    class="item-action-button item-action-button--edit"
                                    title="编辑">
                                    <svg class="w-5 h-5" fill="none" stroke="currentColor"><use href="#icon-edit"></use></svg>
                                </button>
                                <button @click="deleteRegex(index)"
                                    class="item-action-button item-action-button--delete"
                                    title="删除">
                                    <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
                                            d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16">
                                        </path>
                                    </svg>
                                </button>
                            </div>
                        </div>
                    </div>
                </div>
            </div>

            <!-- Tools View -->
</template>

<script>
import { inject } from "vue";
import SettingsPageHeader from "../common/SettingsPageHeader.vue";
// 2026-08-28 Phase 1.6: shared components are declared locally now that the
// app-level global registration workaround has been removed.
export default {
  components: { SettingsPageHeader },
  setup() {
    const ctx = inject("appContext");
    return ctx || {};
  }
};
</script>
