<template>
            <div v-if="currentView === 'worldinfo' || pageOriginHold.includes('worldinfo')" data-page-view="worldinfo" class="management-view">
                <settings-page-header title="世界书" @back="goBack">
                    <template #icon>
                        <svg class="w-6 h-6 md:w-7 md:h-7 mr-2 text-primary-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <use href="#icon-book"></use>
                        </svg>
                    </template>
                    <button @click="openExportModal('worldinfo')" class="settings-icon-button" title="导出">
                        <svg class="w-5 h-5" fill="none" stroke="currentColor"><use href="#icon-export"></use></svg>
                    </button>
                    <label class="settings-icon-button cursor-pointer" title="导入">
                        <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><use href="#icon-import"></use></svg>
                        <input type="file" accept=".json" @change="importWorldInfo" class="hidden">
                    </label>
                    <button @click="createWorldInfo" class="settings-icon-button" title="新建条目">
                        <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 4v16m8-8H4"></path>
                        </svg>
                    </button>
                </settings-page-header>
                <!-- Activation Settings -->
                <div
                    class="bg-white/70 backdrop-blur-sm p-1 rounded-2xl border border-gray-200 shadow-sm mb-4 overflow-hidden">
                    <button @click="showWorldInfoSettings = !showWorldInfoSettings"
                        :class="['w-full flex justify-between items-center px-4 py-3 rounded-xl transition-all font-bold',
                                     showWorldInfoSettings ? 'bg-primary-50 text-primary-700' : 'text-gray-700 hover:bg-gray-50']">
                        <span class="flex items-center">
                            <div
                                :class="['p-1.5 rounded-lg mr-3 transition-colors', showWorldInfoSettings ? 'bg-primary-100 text-primary-600' : 'bg-gray-100 text-gray-500']">
                                <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
                                        d="M12 6V4m0 2a2 2 0 100 4m0-4a2 2 0 110 4m-6 8a2 2 0 100-4m0 4a2 2 0 110-4m0 4v2m0-6V4m6 6v10m6-2a2 2 0 100-4m0 4a2 2 0 110-4m0 4v2m0-6V4">
                                    </path>
                                </svg>
                            </div>
                            全局世界信息/知识书激活设置
                        </span>
                        <svg :class="{'transform rotate-180': showWorldInfoSettings}"
                            class="w-5 h-5 transition-transform duration-300" fill="none" stroke="currentColor"
                            viewBox="0 0 24 24">
                            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 9l-7 7-7-7">
                            </path>
                        </svg>
                    </button>
                    <div v-show="showWorldInfoSettings" class="mt-4 pt-4 border-t border-gray-100 animate-fade-in">
                        <div class="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-5 text-sm">
                            <!-- Scan Depth -->
                            <div>
                                <div class="flex justify-between items-center mb-1">
                                    <label class="font-medium text-gray-600">扫描深度</label>
                                    <span class="text-primary-600 font-mono bg-primary-50 px-2 py-0.5 rounded">{{
                                        worldInfoSettings.scanDepth }}</span>
                                </div>
                                <input type="range" v-model.number="worldInfoSettings.scanDepth" min="0" max="20"
                                    class="w-full touch-range cursor-pointer">
                            </div>
                            <!-- Max Scan Depth -->
                            <div>
                                <div class="flex justify-between items-center mb-1">
                                    <label class="font-medium text-gray-600">最大扫描深度</label>
                                    <span class="text-primary-600 font-mono bg-primary-50 px-2 py-0.5 rounded">{{
                                        worldInfoSettings.maxDepth }}</span>
                                </div>
                                <input type="range" v-model.number="worldInfoSettings.maxDepth" min="0" max="50"
                                    class="w-full touch-range cursor-pointer">
                            </div>
                            <!-- Sticky Retention (steward M3) -->
                            <div>
                                <div class="flex justify-between items-center mb-1">
                                    <label class="font-medium text-gray-600">粘性保留轮数</label>
                                    <span class="text-primary-600 font-mono bg-primary-50 px-2 py-0.5 rounded">{{
                                        worldInfoSettings.stickyTurns }}</span>
                                </div>
                                <input type="range" v-model.number="worldInfoSettings.stickyTurns" min="0" max="10"
                                    class="w-full touch-range cursor-pointer">
                                <div class="text-[10px] text-gray-400 mt-1">条目触发后离开扫描窗口仍保留 N 轮；0 关闭。条目内可单独覆盖。</div>
                            </div>
                            <!-- Recursive Scanning (steward M3) -->
                            <div>
                                <div class="flex justify-between items-center mb-1">
                                    <label class="font-medium text-gray-600">递归扫描深度</label>
                                    <span class="text-primary-600 font-mono bg-primary-50 px-2 py-0.5 rounded">{{
                                        worldInfoSettings.recursionDepth }}</span>
                                </div>
                                <input type="range" v-model.number="worldInfoSettings.recursionDepth" min="0" max="4"
                                    class="w-full touch-range cursor-pointer">
                                <div class="text-[10px] text-gray-400 mt-1">已触发条目的正文继续参与扫描（防环，每条每轮至多触发一次）；0 关闭。</div>
                            </div>
                            <!-- World Info Token Budget (M5-C2: the value
                                 shows the EFFECTIVE budget — 15% of the
                                 context budget while auto — with a badge;
                                 dragging the slider exits auto mode) -->
                            <div>
                                <div class="flex justify-between items-center mb-1">
                                    <div class="flex items-center gap-1.5">
                                        <label class="font-medium text-gray-600">世界书 Token 预算</label>
                                        <span v-if="worldInfoBudgetIsAuto"
                                            class="text-[10px] font-bold text-primary-600 bg-primary-50 px-1.5 py-0.5 rounded border border-primary-100">自动</span>
                                    </div>
                                    <span class="text-primary-600 font-mono bg-primary-50 px-2 py-0.5 rounded">{{
                                        worldInfoBudgetIsAuto
                                            ? (effectiveWorldInfoTokenBudget > 0 ? effectiveWorldInfoTokenBudget + ' tok' : '不限')
                                            : (settings.worldInfoTokenBudget > 0 ? settings.worldInfoTokenBudget + ' tok' : '不限')
                                        }}</span>
                                </div>
                                <input type="range" v-model.number="worldInfoBudgetSlider" min="0" max="16000" step="500"
                                    class="w-full touch-range cursor-pointer">
                                <div class="text-[10px] text-gray-400 mt-1">超预算时按优先级裁剪（常驻优先，触发按 order），始终保底保留最高优先常驻与触发各一条；0 表示不限。与角色卡描述重复的条目自动去重。自动值 = 上下文预算的 15%；拖动滑块即改为手动。</div>
                            </div>
                        </div>
                    </div>
                </div>

                <div id="worldinfo-list" class="space-y-4">
                    <div v-if="worldInfo.length === 0"
                        class="flex flex-col items-center justify-center py-12 text-gray-400">
                        <svg class="w-12 h-12 mb-3 opacity-20" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="1.5"
                                d="M12 6.25v13m0-13C10.83 5.48 9.25 5 7.5 5S4.17 5.48 3 6.25v13C4.17 18.48 5.75 18 7.5 18s3.33.48 4.5 1.25m0-13C13.17 5.48 14.75 5 16.5 5s4.25.48 6 1.25v13c-1.75-.77-3.33-1.25-6-1.25s-4.25.48-6 1.25"></path>
                        </svg>
                        <p class="text-sm font-medium">暂无世界书条目</p>
                        <p class="mt-1 text-xs">点击右上角「新建条目」创建，或通过导出面板导入。</p>
                    </div>
                    <div v-for="(entry, index) in worldInfo" :key="(entry.comment || '') + '_' + index"
                        class="management-item-card bg-white p-4 rounded-xl border border-gray-200 shadow-sm hover:shadow-md transition-all flex justify-between items-center">
                        <div class="management-item-name flex-1 min-w-0 mr-4 flex items-center">
                            <!-- 移动端排序：▲ 独占名称行首（拖拽在触屏上与滚动冲突，
                                 2026-12-06 真机反馈；▼ 落在控件行首），桌面 ≥640px 保留拖拽把手 -->
                            <button type="button" @click.stop="moveWorldInfoEntry(index, -1)" :disabled="index === 0"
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
                                <div class="flex items-center">
                                    <h3 class="font-bold text-gray-800 truncate">{{ entry.comment || '未命名条目' }}</h3>
                                    <span class="hidden md:inline-flex ml-2 text-[10px] px-2 py-0.5 rounded-full border flex-shrink-0"
                                        :class="entry.scope === 'global' ? 'bg-purple-50 text-purple-700 border-purple-200' : 'bg-yellow-50 text-yellow-700 border-yellow-200'">
                                        {{ entry.scope === 'global' ? '全局' : '绑定' }}
                                    </span>
                                </div>
                            </div>
                        </div>
                        <div class="management-item-controls flex items-center space-x-4 flex-shrink-0">
                            <!-- ▼ 与 ▲ 上下对齐，同在卡片左缘（mr-auto 在右对齐的
                                 控件行里把它钉回左缘，其余控件靠右） -->
                            <button type="button" @click.stop="moveWorldInfoEntry(index, 1)" :disabled="index === worldInfo.length - 1"
                                class="hit-expand [--hit-out:-4px] mr-auto flex-shrink-0 p-0.5 text-gray-400 hover:text-primary-600 active:text-primary-700 disabled:opacity-30 md:hidden" title="下移">
                                <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 9l-7 7-7-7"></path>
                                </svg>
                            </button>
                            <label class="relative inline-flex items-center cursor-pointer">
                                <input type="checkbox" :checked="entry.enabled"
                                    @change="setWorldInfoEnabled(entry, $event.target.checked, $event)" class="settings-toggle-input sr-only">
                                <div class="settings-toggle"></div>
                            </label>
                            <div class="flex space-x-2 border-l border-gray-200 pl-4">
                                <button @click="editWorldInfo(index)"
                                    class="item-action-button item-action-button--edit"
                                    title="编辑">
                                    <svg class="w-5 h-5" fill="none" stroke="currentColor"><use href="#icon-edit"></use></svg>
                                </button>
                                <button @click="deleteWorldInfo(index)"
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

        <!-- Modals -->

        <!-- NoMemoryNeededModal -->
        <no-memory-needed-modal></no-memory-needed-modal>
        <!-- ChatImportConfirmModal -->
        <chat-import-confirm-modal></chat-import-confirm-modal>
        <!-- ImportPreviewModal -->
        <import-preview-modal></import-preview-modal>
        <!-- CharacterEditorModal -->
        <character-editor-modal></character-editor-modal>
        <!-- PresetEditorModal -->
        <preset-editor-modal></preset-editor-modal>
        <!-- UiTemplateEditorModal -->
        <ui-template-editor-modal></ui-template-editor-modal>
        <!-- RegexEditorModal -->
        <regex-editor-modal></regex-editor-modal>
        <!-- ActiveToolEditorModal -->
        <active-tool-editor-modal></active-tool-editor-modal>
        <!-- AutoImageGenModal -->
        <auto-image-gen-modal></auto-image-gen-modal>
        <!-- ExportSelectModal -->
        <export-select-modal></export-select-modal>
        <!-- CharacterExportModal -->
        <character-export-modal></character-export-modal>
        <!-- World Info Editor Modal -->
        <div v-if="showWorldInfoEditor"
            class="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-2 md:p-3 animate-fade-in">
            <div
                class="bg-white rounded-2xl border border-gray-200 w-full max-w-3xl flex flex-col shadow-2xl max-h-[94vh] overflow-hidden">
                <!-- Header -->
                <div
                    class="editor-modal-header">
                    <div class="flex items-center gap-3">
                        <div class="p-2 bg-primary-50 text-primary-600 rounded-lg">
                            <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                <use href="#icon-book"></use>
                            </svg>
                        </div>
                        <div>
                            <h3 class="text-lg font-bold text-gray-800 leading-tight">{{ editingWorldInfo.id !==
                                undefined ? '编辑世界书' : '新建世界书' }}</h3>
                            <p class="text-xs text-gray-500">世界书条目</p>
                        </div>
                    </div>
                    <button @click="showWorldInfoEditor = false"
                        class="modal-close-button">
                        <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
                                d="M6 18L18 6M6 6l12 12"></path>
                        </svg>
                    </button>
                </div>

                <!-- Body -->
                <div class="flex-1 p-6 space-y-6 bg-gray-50/30 overflow-y-auto custom-scrollbar">

                    <!-- 1. 基础信息 & 触发条件 -->
                    <div class="grid grid-cols-1 md:grid-cols-2 gap-6">
                        <!-- Left: Basic -->
                        <div class="space-y-4">
                            <div>
                                <label
                                    class="block text-xs font-bold text-gray-600 uppercase tracking-wide mb-1.5">名称/备注
                                    (Comment)</label>
                                <input v-model="editingWorldInfo.data.comment" type="text"
                                    class="w-full bg-white border border-gray-200 rounded-xl px-4 py-2.5 text-gray-800 focus:ring-2 focus:ring-primary-500 focus:border-primary-500 focus:outline-none transition-all shadow-sm font-medium"
                                    placeholder="例如：主城描述">
                            </div>
                            <div>
                                <label class="block text-xs font-bold text-gray-600 uppercase tracking-wide mb-1.5">作用范围</label>
                                <custom-select v-model="editingWorldInfo.data.scope" :options="scopeOptions">
                                </custom-select>
                            </div>
                            <div>
                                <label class="block text-xs font-bold text-gray-600 uppercase tracking-wide mb-1.5">主关键词
                                    (Keys)</label>
                                <div class="relative">
                                    <input
                                        :value="worldInfoKeysText"
                                        @input="updateEditingWorldInfoKeys($event.target.value)"
                                        type="text"
                                        class="w-full bg-white border border-gray-200 rounded-xl px-4 py-2.5 text-gray-800 focus:ring-2 focus:ring-primary-500 focus:border-primary-500 focus:outline-none transition-all shadow-sm"
                                        placeholder="逗号分隔，留空则需勾选'常驻'">
                                </div>
                                <div v-if="editingWorldInfo.data.keys && editingWorldInfo.data.keys.length"
                                    class="mt-2 flex flex-wrap gap-1.5">
                                    <span v-for="(key, keyIndex) in editingWorldInfo.data.keys"
                                        :key="'wi-key-' + keyIndex + '-' + key"
                                        :title="key"
                                        class="inline-flex items-center max-w-full rounded-xl border border-primary-100 bg-primary-50 px-2.5 py-1.5 text-xs font-bold text-primary-700 shadow-sm">
                                        <span :class="editingWorldInfo.data.useRegex ? 'break-all whitespace-normal leading-relaxed' : 'truncate'">{{ key }}</span>
                                    </span>
                                </div>
                            </div>
                            <!-- Match Strategy Tags -->
                            <div class="flex flex-wrap gap-2">
                                <label
                                    :class="['flex-1 flex items-center justify-center space-x-1.5 cursor-pointer px-3 py-1.5 border rounded-xl transition-all select-none shadow-sm active:scale-95',
                                               editingWorldInfo.data.useRegex ? 'bg-primary-50 border-primary-200 text-primary-700' : 'bg-white border-gray-200 text-gray-600 hover:border-primary-300']">
                                    <input type="checkbox" v-model="editingWorldInfo.data.useRegex"
                                        @change="updateEditingWorldInfoKeys(worldInfoKeysText)" class="hidden">
                                    <svg v-if="editingWorldInfo.data.useRegex" class="w-3.5 h-3.5" fill="none"
                                        stroke="currentColor" viewBox="0 0 24 24">
                                        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="3"
                                            d="M5 13l4 4L19 7"></path>
                                    </svg>
                                    <span class="text-xs font-bold">正则匹配</span>
                                </label>
                                <label
                                    :class="['flex-1 flex items-center justify-center space-x-1.5 cursor-pointer px-3 py-1.5 border rounded-xl transition-all select-none shadow-sm active:scale-95',
                                               editingWorldInfo.data.constant ? 'bg-primary-50 border-primary-200 text-primary-700' : 'bg-white border-gray-200 text-gray-600 hover:border-primary-300']"
                                    title="常驻条目无需关键词触发，启用后始终插入">
                                    <input type="checkbox" v-model="editingWorldInfo.data.constant"
                                        class="hidden">
                                    <svg v-if="editingWorldInfo.data.constant" class="w-3.5 h-3.5" fill="none"
                                        stroke="currentColor" viewBox="0 0 24 24">
                                        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="3"
                                            d="M5 13l4 4L19 7"></path>
                                    </svg>
                                    <span class="text-xs font-bold">始终常驻</span>
                                </label>
                            </div>
                        </div>

                        <!-- Right: Position & Probability -->
                        <div
                            class="bg-white border border-gray-200 rounded-xl p-4 shadow-sm flex flex-col justify-between">
                            <div class="space-y-4">
                                <div>
                                    <label
                                        class="block text-xs font-bold text-gray-600 uppercase tracking-wide mb-1.5">插入位置</label>
                                    <custom-select v-model="editingWorldInfo.data.position" :options="worldInfoPositionOptions"
                                        button-class="bg-white text-sm focus:ring-4 focus:ring-primary-500/10"
                                        menu-class="text-sm">
                                    </custom-select>
                                </div>
                                <div class="grid grid-cols-2 gap-3">
                                    <div>
                                        <label class="block text-xs text-gray-500 mb-1">顺序</label>
                                        <input type="number" inputmode="numeric" v-model.number="editingWorldInfo.data.order"
                                            class="w-full bg-white border border-gray-200 rounded-lg px-3 py-1.5 text-sm focus:ring-2 focus:ring-primary-500 focus:outline-none"
                                            placeholder="100">
                                    </div>
                                    <div>
                                        <label
                                            class="block text-xs font-bold text-gray-600 uppercase tracking-wide mb-1.5">触发概率
                                            (%)</label>
                                        <div
                                            :class="['flex items-center border rounded-xl transition-all overflow-hidden shadow-sm',
                                                     editingWorldInfo.data.useProbability ? 'border-primary-300 ring-2 ring-primary-500/10' : 'border-gray-200 opacity-60']">
                                            <button
                                                @click="editingWorldInfo.data.useProbability = !editingWorldInfo.data.useProbability"
                                                :class="['px-3 py-2.5 transition-colors border-r hit-expand [--hit-out:-4px]',
                                                             editingWorldInfo.data.useProbability ? 'bg-primary-600 text-white border-primary-600' : 'bg-gray-100 text-gray-400 border-gray-200']">
                                                <svg class="w-4 h-4" fill="none" stroke="currentColor"
                                                    viewBox="0 0 24 24">
                                                    <path stroke-linecap="round" stroke-linejoin="round"
                                                        stroke-width="2.5" d="M13 10V3L4 14h7v7l9-11h-7z"></path>
                                                </svg>
                                            </button>
                                            <input type="number" inputmode="numeric" v-model.number="editingWorldInfo.data.probability"
                                                min="0" max="100"
                                                class="w-full bg-white px-3 py-1.5 text-sm font-bold text-gray-700 focus:outline-none"
                                                :disabled="!editingWorldInfo.data.useProbability" placeholder="100">
                                        </div>
                                    </div>
                                </div>
                                <div>
                                    <label
                                        class="block text-xs font-bold text-gray-600 uppercase tracking-wide mb-1.5">自定义扫描深度</label>
                                    <input type="number" inputmode="numeric" v-model.number="editingWorldInfo.data.scanDepth"
                                        class="w-full bg-white border border-gray-200 rounded-lg px-3 py-1.5 text-sm focus:ring-2 focus:ring-primary-500 focus:outline-none"
                                        placeholder="默认">
                                </div>
                                <div>
                                    <label
                                        class="block text-xs font-bold text-gray-600 uppercase tracking-wide mb-1.5">粘性保留轮数</label>
                                    <input type="number" inputmode="numeric" v-model.number="editingWorldInfo.data.stickyTurns"
                                        class="w-full bg-white border border-gray-200 rounded-lg px-3 py-1.5 text-sm focus:ring-2 focus:ring-primary-500 focus:outline-none"
                                        placeholder="跟随全局">
                                </div>
                                <div v-if="editingWorldInfo.data.position === 'at_depth'"
                                    class="pt-2 border-t border-gray-100">
                                    <label class="block text-xs text-gray-500 mb-1">插入深度 <span
                                            class="text-[10px] text-gray-400">@D</span></label>
                                    <input type="number" inputmode="numeric" v-model.number="editingWorldInfo.data.depth"
                                        class="w-full bg-white border border-gray-200 rounded-lg px-3 py-1.5 text-sm focus:ring-2 focus:ring-primary-500 focus:outline-none"
                                        placeholder="4">
                                </div>
                            </div>
                        </div>
                    </div>

                    <!-- 2. Content (Central Area) -->
                    <div>
                        <label
                            class="block text-xs font-bold text-gray-600 uppercase tracking-wide mb-1.5 flex justify-between">
                            <span>内容</span>
                            <span
                                class="text-[10px] font-normal normal-case bg-gray-100 px-1.5 rounded text-gray-500">{{
                                (editingWorldInfo.data.content || '').length }} 字符</span>
                        </label>
                        <textarea v-model="editingWorldInfo.data.content" rows="12"
                            class="w-full bg-white border border-gray-200 rounded-xl px-4 py-3 text-gray-800 focus:ring-2 focus:ring-primary-500 focus:border-primary-500 focus:outline-none text-sm shadow-inner leading-relaxed resize-y min-h-[260px]"
                            placeholder="在此输入世界书条目的具体内容..."></textarea>
                    </div>
                </div>

                <!-- Footer -->
                <div
                    class="p-4 md:p-5 border-t border-gray-100 flex justify-end space-x-3 bg-gray-50/80 backdrop-blur-sm flex-shrink-0 wi-footer">
                    <button @click="showWorldInfoEditor = false"
                            class="modal-secondary-button">取消</button>
                    <button @click="saveWorldInfo"
                        class="modal-primary-button">
                        <svg class="w-4 h-4 mr-2" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 13l4 4L19 7">
                            </path>
                        </svg>
                        保存条目
                    </button>
                </div>
            </div>
        </div>

</template>

<script>
import { inject, computed, toValue } from "vue";
import SettingsPageHeader from "../common/SettingsPageHeader.vue";
import { RPHubCustomSelect as CustomSelect } from "../../modules/ui-select.mjs";
import NoMemoryNeededModal from "../worldinfo/NoMemoryNeededModal.vue";
import ChatImportConfirmModal from "../worldinfo/ChatImportConfirmModal.vue";
import ImportPreviewModal from "../worldinfo/ImportPreviewModal.vue";
import CharacterEditorModal from "../worldinfo/CharacterEditorModal.vue";
import PresetEditorModal from "../worldinfo/PresetEditorModal.vue";
import UiTemplateEditorModal from "../worldinfo/UiTemplateEditorModal.vue";
import RegexEditorModal from "../worldinfo/RegexEditorModal.vue";
import ActiveToolEditorModal from "../worldinfo/ActiveToolEditorModal.vue";
import AutoImageGenModal from "../worldinfo/AutoImageGenModal.vue";
import ExportSelectModal from "../worldinfo/ExportSelectModal.vue";
import CharacterExportModal from "../worldinfo/CharacterExportModal.vue";
// 2026-08-28 Phase 1.6: shared components are declared locally now that the
// app-level global registration workaround has been removed.
// 2026-11-28 (audit #9): the 11 domain modals moved to src/components/worldinfo/;
// this file is back to the world-info body (list + editor + header actions).
export default {
  components: {
    SettingsPageHeader,
    CustomSelect,
    NoMemoryNeededModal,
    ChatImportConfirmModal,
    ImportPreviewModal,
    CharacterEditorModal,
    PresetEditorModal,
    UiTemplateEditorModal,
    RegexEditorModal,
    ActiveToolEditorModal,
    AutoImageGenModal,
    ExportSelectModal,
    CharacterExportModal
  },
  setup() {
    const ctx = inject("appContext");
    // M5-C2: in auto mode the slider tracks the EFFECTIVE (derived) budget;
    // the first drag writes the stored value and flips the manual flag.
    // inject("appContext") hands over raw computed REFS — the template
    // auto-unwraps them, script access does not, so unwrap via toValue or
    // Number(ref) lands on NaN → 0 and the slider sits dead at zero.
    const worldInfoBudgetSlider = computed({
      get: () => (toValue(ctx?.worldInfoBudgetIsAuto)
        ? Number(toValue(ctx?.effectiveWorldInfoTokenBudget)) || 0
        : Number(ctx?.settings?.worldInfoTokenBudget) || 0),
      set: (value) => {
        if (!ctx?.settings) return;
        ctx.settings.worldInfoTokenBudget = value;
        ctx.markWorldInfoBudgetManual();
      }
    });
    return { ...(ctx || {}), worldInfoBudgetSlider };
  }
};
</script>
