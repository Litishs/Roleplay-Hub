<template>
            <div v-if="currentView === 'presets' || pageOriginHold.includes('presets')" class="management-view">
                <settings-page-header title="预设" @back="goBack">
                    <template #icon>
                        <svg class="w-6 h-6 md:w-7 md:h-7 mr-2 text-primary-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 6V4m0 2a2 2 0 100 4m0-4a2 2 0 110 4m-6 8a2 2 0 100-4m0 4a2 2 0 110-4m0 4v2m0-6V4m6 6v10m6-2a2 2 0 100-4m0 4a2 2 0 110-4m0 4v2m0-6V4"></path>
                        </svg>
                    </template>
                    <!-- 分组级操作（白色） -->
                    <button @click="showPresetExportModal = true" class="settings-icon-button" title="导出预设">
                        <svg class="w-5 h-5" fill="none" stroke="currentColor"><use href="#icon-export"></use></svg>
                    </button>
                    <label class="settings-icon-button cursor-pointer" title="导入分组">
                        <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><use href="#icon-import"></use></svg>
                        <input type="file" accept=".json" @change="importPresetGroups" class="hidden">
                    </label>
                    <button @click="openCreateGroupModal" class="settings-icon-button" title="新建分组">
                        <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 4v16m8-8H4"></path>
                        </svg>
                    </button>
                    <!-- 删除分组模式（2026-12-06）：组头删除键在窄屏会被 summary 的
                         8rem 钳位挤成省略号，动作上移到顶栏最右，批量选择一次确认 -->
                    <button v-if="!groupDeleteMode" @click="enterGroupDeleteMode"
                        class="settings-icon-button settings-icon-button--danger" title="删除分组">
                        <svg class="w-5 h-5" fill="none" stroke="currentColor"><use href="#icon-delete"></use></svg>
                    </button>
                    <template v-else>
                        <button @click="exitGroupDeleteMode" class="settings-icon-button" title="取消删除">
                            <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12"></path>
                            </svg>
                        </button>
                        <button @click="confirmGroupDelete" :disabled="selectedDeleteGroupIds.size === 0"
                            class="settings-icon-button settings-icon-button--danger relative disabled:opacity-50" title="确认删除">
                            <svg class="w-5 h-5" fill="none" stroke="currentColor"><use href="#icon-delete"></use></svg>
                            <span v-if="selectedDeleteGroupIds.size"
                                class="absolute -top-1 -right-1 bg-white text-red-600 text-[10px] font-bold px-1.5 py-0.5 rounded-full border border-red-200 leading-none">{{ selectedDeleteGroupIds.size }}</span>
                        </button>
                    </template>
                </settings-page-header>

                <div id="presets-list" class="space-y-4">
                    <div v-if="presetGroupsView.length === 0"
                        class="flex flex-col items-center justify-center py-12 text-gray-400">
                        <svg class="w-12 h-12 mb-3 opacity-20" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="1.5"
                                d="M3 7a2 2 0 012-2h4l2 2h8a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2V7z"></path>
                        </svg>
                        <p class="text-sm font-medium">暂无预设分组</p>
                        <p class="mt-1 text-xs">点击右上角「新建分组」创建，或导入预设文件。</p>
                    </div>
                    <!-- 预设分组（手风琴 + 标准卡片壳）：settings-group-card 白底/
                         圆角/描边/裁剪与设置页同款，展开体的白底属于卡片自身，
                         不再是底图上无边界的白斑（2026-12-06 真机反馈） -->
                    <section v-for="group in presetGroupsView" :key="group.id"
                        class="settings-group rounded-xl overflow-hidden"
                        :class="{'ring-2 ring-red-500': groupDeleteMode && selectedDeleteGroupIds.has(group.id)}">
                      <div class="settings-group-card" :class="{ 'is-open': isGroupOpen(group.id) }">
                        <div class="settings-accordion">
                        <button type="button"
                            @click="groupDeleteMode ? toggleGroupDeleteSelection(group) : toggleGroup(group.id)"
                            class="settings-accordion-trigger"
                            :aria-expanded="isGroupOpen(group.id)"
                            :aria-controls="'preset-group-panel-' + group.id">
                            <span class="settings-accordion-icon settings-accordion-avatar">
                                <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M3 7a2 2 0 012-2h4l2 2h8a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2V7z"></path>
                                </svg>
                            </span>
                            <span class="settings-accordion-copy">
                                <span class="settings-accordion-title">
                                    {{ group.name }}
                                    <span v-if="group.builtin"
                                        class="hidden md:inline-flex text-[10px] px-2 py-0.5 rounded-full border font-bold align-middle ml-1 bg-gray-100 text-gray-500 border-gray-300">内置</span>
                                </span>
                                <span class="settings-accordion-description">
                                    {{ group.presetCount }} 条预设 · {{ group.enabled ? '启用中' : '未启用' }}
                                </span>
                            </span>
                            <span class="settings-accordion-summary">
                                <!-- 删除模式下选择圈自己接管点击（带扩热区）；普通模式
                                     开关阻止冒泡以免连带展开/收起手风琴 -->
                                <label v-if="!groupDeleteMode" @click.stop
                                    class="relative inline-flex items-center cursor-pointer" title="启用/关闭该分组（同一时间仅启用一个分组）">
                                    <input type="checkbox" class="settings-toggle-input sr-only"
                                        :checked="group.enabled"
                                        @change="setActivePresetGroup(group.id)">
                                    <div class="settings-toggle"></div>
                                </label>
                                <span v-else @click.stop="toggleGroupDeleteSelection(group)"
                                    class="hit-expand [--hit-out:-6px] w-6 h-6 rounded-full border-2 flex items-center justify-center flex-shrink-0 cursor-pointer"
                                    :class="group.builtin ? 'border-gray-300 opacity-40' : (selectedDeleteGroupIds.has(group.id) ? 'bg-red-500 border-red-500' : 'border-gray-400')"
                                    :title="group.builtin ? '默认预设组不可删除' : '点击选择'"
                                    :aria-checked="!group.builtin && selectedDeleteGroupIds.has(group.id)" role="checkbox"
                                    :aria-label="group.builtin ? '默认预设组不可删除' : `选择 ${group.name}`">
                                    <svg v-if="!group.builtin && selectedDeleteGroupIds.has(group.id)" class="w-4 h-4 text-white" fill="none"
                                        stroke="currentColor" viewBox="0 0 24 24">
                                        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="3" d="M5 13l4 4L19 7"></path>
                                    </svg>
                                </span>
                            </span>
                            <svg :class="{'rotate-180': isGroupOpen(group.id)}"
                                class="settings-collapse-chevron settings-accordion-chevron" fill="none"
                                stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 9l-7 7-7-7"></path>
                            </svg>
                        </button>

                        <div :id="'preset-group-panel-' + group.id" class="settings-collapse"
                            :class="{'is-open': isGroupOpen(group.id)}"
                            :aria-hidden="!isGroupOpen(group.id)" :inert="!isGroupOpen(group.id)">
                            <div class="settings-collapse__inner">
                                <div class="settings-collapse__content settings-panel-body">
                                    <!-- 组内新建条目（蓝色） -->
                                    <button v-if="!groupDeleteMode" @click="createPreset(group.id)"
                                        class="settings-create-button inline-flex items-center gap-1 text-sm px-3 py-2 mb-3" title="在该分组新建预设">
                                        <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 4v16m8-8H4"></path>
                                        </svg>
                                        新建预设
                                    </button>
                                    <p v-if="group.presets.length === 0" class="text-xs text-gray-400 py-2">
                                        该分组暂无预设
                                    </p>
                                    <!-- 组内条目容器：桌面 ≥640px 在其上初始化 Sortable 拖拽
                                         （移动端走 ▲▼，见条目左侧按钮） -->
                                    <div :id="'preset-items-' + group.id" class="space-y-2">
                                    <div v-for="(item, index) in group.presets" :key="item.preset.name + index"
                                        class="management-item-card bg-white p-4 rounded-2xl border border-gray-200 flex items-center justify-between group shadow-sm hover:shadow-md transition-all mb-2">
                                        <div class="management-item-name flex items-center flex-1 min-w-0 mr-4">
                                            <!-- 移动端排序：▲ 独占名称行首（拖拽在触屏上与滚动冲突
                                                 且难以发现，2026-12-06 真机反馈；▼ 落在控件行首） -->
                                            <button type="button" v-if="!groupDeleteMode" @click.stop="movePresetWithinGroup(item.index, -1)" :disabled="index === 0"
                                                class="hit-expand [--hit-out:-4px] mr-1 flex-shrink-0 p-0.5 text-gray-400 hover:text-primary-600 active:text-primary-700 disabled:opacity-30 md:hidden" title="上移">
                                                <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 15l7-7 7 7"></path>
                                                </svg>
                                            </button>
                                            <div class="cursor-move hidden md:block text-gray-400 mr-3 hover:text-gray-600 flex-shrink-0" title="拖动排序" v-if="!groupDeleteMode">
                                                <svg class="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
                                                        d="M4 8h16M4 16h16"></path>
                                                </svg>
                                            </div>
                                            <div class="flex-1 min-w-0">
                                                <div class="flex items-center gap-2 min-w-0">
                                                    <h3 class="font-bold text-gray-800 truncate">{{ item.preset.name }}</h3>
                                                    <span :class="['hidden md:inline-flex text-[10px] px-2 py-0.5 rounded-full border font-bold flex-shrink-0', getPresetRoleBadgeClass(item.preset)]">
                                                        {{ getPresetRoleDisplayLabel(item.preset) }}
                                                    </span>
                                                </div>
                                            </div>
                                        </div>
                                        <div class="management-item-controls flex items-center space-x-4 flex-shrink-0" v-if="!groupDeleteMode">
                                            <!-- ▼ 与 ▲ 上下对齐，同在卡片左缘（mr-auto 在右对齐的
                                                 控件行里把它钉回左缘，其余控件靠右） -->
                                            <button type="button" @click.stop="movePresetWithinGroup(item.index, 1)" :disabled="index === group.presets.length - 1"
                                                class="hit-expand [--hit-out:-4px] mr-auto flex-shrink-0 p-0.5 text-gray-400 hover:text-primary-600 active:text-primary-700 disabled:opacity-30 md:hidden" title="下移">
                                                <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 9l-7 7-7-7"></path>
                                                </svg>
                                            </button>
                                            <!-- 组内条目操作（蓝色） -->
                                            <div class="flex space-x-2 border-l border-gray-200 pl-4">
                                                <button @click="editPreset(item.index)"
                                                    class="item-action-button item-action-button--edit"
                                                    title="编辑">
                                                    <svg class="w-5 h-5" fill="none" stroke="currentColor"><use href="#icon-edit"></use></svg>
                                                </button>
                                                <button @click="deletePreset(item.index)"
                                                    class="item-action-button item-action-button--delete"
                                                    title="删除">
                                                    <svg class="w-5 h-5" fill="none" stroke="currentColor"><use href="#icon-delete"></use></svg>
                                                </button>
                                            </div>
                                            <!-- 启用滑块固定在最右 -->
                                            <label class="relative inline-flex items-center cursor-pointer">
                                                <input type="checkbox" v-model="item.preset.enabled" class="settings-toggle-input sr-only">
                                                <div class="settings-toggle"></div>
                                            </label>
                                        </div>
                                    </div>
                                    </div>
                                </div>
                            </div>
                        </div>
                      </div>
                    </div>
                    </section>
                </div>

                <!-- 新建分组弹窗（应用自带 fixed overlay 模态） -->
                <div v-if="showCreateGroupModal"
                    class="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4">
                    <div class="bg-white rounded-2xl border border-gray-200 w-full max-w-md flex flex-col shadow-2xl max-h-[94vh] overflow-hidden">
                        <div class="editor-modal-header">
                            <div class="flex items-center gap-3">
                                <div class="p-2 bg-primary-50 text-primary-600 rounded-lg">
                                    <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M3 7a2 2 0 012-2h4l2 2h8a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2V7z"></path>
                                    </svg>
                                </div>
                                <h3 class="text-lg font-bold text-gray-800 leading-tight">新建预设分组</h3>
                            </div>
                            <button @click="showCreateGroupModal = false"
                                class="modal-close-button">
                                <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
                                        d="M6 18L18 6M6 6l12 12"></path>
                                </svg>
                            </button>
                        </div>
                        <div class="flex-1 p-6 space-y-4 bg-gray-50/30 overflow-y-auto custom-scrollbar">
                            <div>
                                <label class="block text-xs font-bold text-gray-600 uppercase tracking-wide mb-1.5">分组名称</label>
                                <input v-model="newGroupName" type="text" placeholder="请输入分组名称"
                                    class="w-full bg-white border border-gray-200 rounded-xl px-4 py-2.5 text-gray-800 focus:ring-2 focus:ring-primary-500 focus:border-primary-500 focus:outline-none transition-all shadow-sm font-medium" />
                            </div>
                            <div class="space-y-2">
                                <label class="flex items-start gap-3 p-3 rounded-xl border cursor-pointer hover:bg-gray-50">
                                    <input type="radio" value="default" v-model="newGroupSeed" class="mt-1">
                                    <span class="flex-1">
                                        <span class="block text-sm font-bold text-gray-800">基于默认预设新建</span>
                                        <span class="block text-xs text-gray-500">自动复制当前全部默认预设作为该分组的初始条目</span>
                                    </span>
                                </label>
                                <label class="flex items-start gap-3 p-3 rounded-xl border cursor-pointer hover:bg-gray-50">
                                    <input type="radio" value="blank" v-model="newGroupSeed" class="mt-1">
                                    <span class="flex-1">
                                        <span class="block text-sm font-bold text-gray-800">基于空白分组新建</span>
                                        <span class="block text-xs text-gray-500">创建一个不含初始预设条目的空分组</span>
                                    </span>
                                </label>
                            </div>
                        </div>
                        <div class="p-4 md:p-5 border-t border-gray-100 flex justify-end space-x-3 bg-gray-50/80 backdrop-blur-sm flex-shrink-0">
                            <button @click="showCreateGroupModal = false"
                                    class="modal-secondary-button">取消</button>
                            <button @click="confirmCreateGroup"
                                class="modal-primary-button">创建</button>
                        </div>
                    </div>
                </div>

                <!-- 导出预设弹窗（分组/单条勾选 + 格式选择） -->
                <PresetExportModal v-if="showPresetExportModal" @close="showPresetExportModal = false" />
            </div>

            <!-- UI Templates View -->
</template>

<script>
import { computed, inject, nextTick, onMounted, ref, watch } from "vue";
import SettingsPageHeader from "../common/SettingsPageHeader.vue";
import PresetExportModal from "./PresetExportModal.vue";
import { RPHubCustomSelect as CustomSelect } from "../../modules/ui-select.mjs";
import { motionDuration } from "../../modules/motion-preference.mjs";
// Split from WorldInfoPanel.vue (2026-11-28, audit #9): this modal belongs
// to its own domain; all state and handlers still come from the shared
// app context, so behavior is unchanged.
export default {
  components: { SettingsPageHeader, PresetExportModal },
  setup() {
    const ctx = inject("appContext");
    const app = ctx || {};

    // 手风琴展开状态：分组默认全部收纳（含默认预设组），展开状态仅存本会话
    const openGroupIds = ref(new Set());
    const isGroupOpen = (id) => openGroupIds.value.has(id);
    const toggleGroup = (id) => {
      const next = new Set(openGroupIds.value);
      if (next.has(id)) next.delete(id); else next.add(id);
      openGroupIds.value = next;
    };

    // 分组视图：每个分组携带组内预设（含全局 index，供 editPreset/deletePreset 使用）
    const presetGroupsView = computed(() => {
      const groups = Array.isArray(app.presetGroups?.value) ? app.presetGroups.value : [];
      const allPresets = Array.isArray(app.presets?.value) ? app.presets.value : [];
      return groups.map(g => ({
        ...g,
        presetCount: allPresets.filter(p => (p.group || 'default') === g.id).length,
        presets: allPresets
          .map((preset, index) => ({ preset, index }))
          .filter(({ preset }) => (preset.group || 'default') === g.id)
      }));
    });

    // —— 删除分组模式（2026-12-06）——
    // 组头删除键在窄屏会被 settings-accordion-summary 的 8rem 钳位挤成省略号
    // （该样式本为文字值设计，开关+按钮约 102px 放不进），动作上移到顶栏最右：
    // 进入批量选择模式后点分组行勾选，顶栏一次确认。默认组（builtin）不可删。
    const groupDeleteMode = ref(false);
    const selectedDeleteGroupIds = ref(new Set());
    const enterGroupDeleteMode = () => {
      selectedDeleteGroupIds.value = new Set();
      groupDeleteMode.value = true;
    };
    const exitGroupDeleteMode = () => {
      groupDeleteMode.value = false;
      selectedDeleteGroupIds.value = new Set();
    };
    const toggleGroupDeleteSelection = (group) => {
      if (group.builtin) return;
      const next = new Set(selectedDeleteGroupIds.value);
      if (next.has(group.id)) next.delete(group.id); else next.add(group.id);
      selectedDeleteGroupIds.value = next;
    };
    const confirmGroupDelete = () => {
      const ids = [...selectedDeleteGroupIds.value];
      if (ids.length === 0) return;
      const deletable = ids.filter(id => {
        const group = app.presetGroups?.value.find(g => g.id === id);
        return group && !group.builtin;
      });
      if (deletable.length === 0) return;
      const count = (app.presets?.value || []).filter(p => deletable.includes(p.group)).length;
      const hadEnabled = (app.presetGroups?.value || []).some(g => deletable.includes(g.id) && g.enabled);
      app.confirmAction?.(`确定要删除所选 ${deletable.length} 个分组及组内共 ${count} 条预设吗？此操作无法撤销。`, () => {
        app.presetGroups.value = app.presetGroups.value.filter(g => !deletable.includes(g.id));
        app.presets.value = app.presets.value.filter(p => !deletable.includes(p.group));
        // 被删分组若含启用组，回落到默认预设组（同一时间仅启用一个）
        if (hadEnabled) {
          app.presetGroups.value = app.presetGroups.value.map(g => ({ ...g, enabled: g.id === 'default' }));
        }
        app.showToast?.(`已删除 ${deletable.length} 个预设分组`, 'success');
      });
      exitGroupDeleteMode();
    };

    // —— 组内条目排序（2026-12-06 重写）——
    // 旧接线把 Sortable 绑在 #presets-list（现装的是分组手风琴）并按分组位置
    // splice 条目扁平数组：抓条目把手会拖走整个分组且错改其它组条目顺序。
    // 现在：移动端 ▲▼ 相邻交换（触屏拖拽与滚动冲突且难以发现）；桌面 ≥640px
    // 按分组容器初始化 Sortable，粒度正确。
    const movePresetWithinGroup = (globalIndex, delta) => {
      const presets = app.presets?.value || [];
      const preset = presets[globalIndex];
      if (!preset) return;
      const groupId = preset.group || 'default';
      const indices = [];
      presets.forEach((p, i) => { if ((p.group || 'default') === groupId) indices.push(i); });
      const pos = indices.indexOf(globalIndex);
      const target = pos + delta;
      if (target < 0 || target >= indices.length) return;
      const next = [...presets];
      [next[indices[pos]], next[indices[target]]] = [next[indices[target]], next[indices[pos]]];
      app.presets.value = next;
      app.saveData?.();
    };
    const reorderPresetInGroup = (groupId, fromPos, toPos) => {
      if (fromPos === toPos || fromPos === null || toPos === null) return;
      const presets = app.presets?.value || [];
      const indices = [];
      presets.forEach((p, i) => { if ((p.group || 'default') === groupId) indices.push(i); });
      if (fromPos >= indices.length || toPos >= indices.length) return;
      const next = [...presets];
      const ordered = indices.map(i => next[i]);
      const [moved] = ordered.splice(fromPos, 1);
      ordered.splice(toPos, 0, moved);
      indices.forEach((flatIndex, pos) => { next[flatIndex] = ordered[pos]; });
      app.presets.value = next;
      app.saveData?.();
    };
    const initGroupSortables = () => {
      if (typeof window === 'undefined' || !window.matchMedia('(min-width: 640px)').matches) return;
      if (typeof Sortable === 'undefined') return;
      nextTick(() => {
        presetGroupsView.value.forEach(group => {
          const el = document.getElementById('preset-items-' + group.id);
          if (!el || el.dataset.rphSortable === '1') return;
          el.dataset.rphSortable = '1';
          new Sortable(el, {
            handle: '.cursor-move',
            animation: motionDuration(150),
            onEnd: ({ oldIndex, newIndex }) => {
              if (oldIndex === newIndex) return;
              // Sortable 已移动 DOM；先还原，再按状态重渲染（与 app.mjs 同模式）
              const movedElement = el.children[newIndex];
              el.insertBefore(movedElement, el.children[oldIndex < newIndex ? oldIndex : oldIndex + 1]);
              reorderPresetInGroup(group.id, oldIndex, newIndex);
            }
          });
        });
      });
    };
    onMounted(() => { nextTick(initGroupSortables); });
    watch(() => presetGroupsView.value.map(g => g.id).join('|'), () => { nextTick(initGroupSortables); });

    // 导出预设弹窗（选择粒度/格式在弹窗内，见 PresetExportModal）
    const showPresetExportModal = ref(false);

    // 新建分组弹窗
    const showCreateGroupModal = ref(false);
    const newGroupName = ref('');
    const newGroupSeed = ref('default');
    const openCreateGroupModal = () => {
      newGroupName.value = '';
      newGroupSeed.value = 'default';
      showCreateGroupModal.value = true;
    };
    const confirmCreateGroup = () => {
      app.createPresetGroup?.({ name: newGroupName.value, seedFromDefault: newGroupSeed.value === 'default' });
      showCreateGroupModal.value = false;
    };

    return {
      ...app,
      presetGroupsView,
      isGroupOpen,
      toggleGroup,
      groupDeleteMode,
      selectedDeleteGroupIds,
      enterGroupDeleteMode,
      exitGroupDeleteMode,
      toggleGroupDeleteSelection,
      confirmGroupDelete,
      movePresetWithinGroup,
      showPresetExportModal,
      showCreateGroupModal,
      newGroupName,
      newGroupSeed,
      openCreateGroupModal,
      confirmCreateGroup
    };
  }
};
</script>
