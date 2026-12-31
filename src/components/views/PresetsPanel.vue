<template>
            <div v-if="currentView === 'presets' || pageOriginHold.includes('presets')" class="management-view">
                <settings-page-header title="预设" @back="onHeaderBack">
                    <template #icon>
                        <svg class="w-6 h-6 md:w-7 md:h-7 mr-2 text-primary-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 6V4m0 2a2 2 0 100 4m0-4a2 2 0 110 4m-6 8a2 2 0 100-4m0 4a2 2 0 110-4m0 4v2m0-6V4m6 6v10m6-2a2 2 0 100-4m0 4a2 2 0 110-4m0 4v2m0-6V4"></path>
                        </svg>
                    </template>
                    <template v-if="!presetSortActive">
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
                    </template>
                    <button v-else type="button" @click="completePresetSortMode"
                        class="inline-flex items-center rounded-xl bg-primary-600 text-white text-sm font-bold px-4 min-h-[36px] active:scale-95 transition-transform">
                        完成
                    </button>
                </settings-page-header>

                <div id="presets-list" class="space-y-4">
                    <p v-if="presetSortActive" class="px-1 pb-2 text-[11px] text-gray-400">
                        按住条目左侧握把拖动调整顺序（组内），靠近上下边缘自动滚动</p>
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
                            :aria-disabled="presetSortActive || undefined"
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
                                <!-- 组头右侧三态（2026-12-31 R2）：普通=组级开关；删除模式
                                     =选择圈；排序模式=什么都不放（旧 v-if/v-else 配对让排序
                                     模式落进选择圈分支，组头出现无意义的可点圆圈）。 -->
                                <label v-if="!groupDeleteMode && !presetSortActive" @click.stop
                                    class="relative inline-flex items-center cursor-pointer" title="启用/关闭该分组（同一时间仅启用一个分组）">
                                    <input type="checkbox" class="settings-toggle-input sr-only"
                                        :checked="group.enabled"
                                        @change="setActivePresetGroup(group.id)">
                                    <div class="settings-toggle"></div>
                                </label>
                                <span v-else-if="groupDeleteMode" @click.stop="toggleGroupDeleteSelection(group)"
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
                                    <!-- 组体动作行（2026-12-31 R2）：排序入口下沉到每组——顶栏
                                         全局排序在多组下有歧义（落点像第一组、与启用状态无关）；
                                         新建预设纯图标化右移，两者并肩右对齐。单条目组没有可
                                         调的顺序，不显示排序键；排序模式中整行隐藏。 -->
                                    <div v-if="!groupDeleteMode && !presetSortActive" class="flex items-center justify-end gap-2 mb-3">
                                        <button v-if="group.presets.length > 1" type="button" @click="enterPresetSortMode(group.id)"
                                            class="settings-icon-button" title="调整本组顺序">
                                            <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="m3 16 4 4 4-4M7 20V4"></path>
                                                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="m21 8-4-4-4 4M17 4v16"></path>
                                            </svg>
                                        </button>
                                        <button type="button" @click="createPreset(group.id)"
                                            class="settings-create-button inline-flex items-center p-2.5" title="在该分组新建预设">
                                            <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 4v16m8-8H4"></path>
                                            </svg>
                                        </button>
                                    </div>
                                    <p v-if="group.presets.length === 0" class="text-xs text-gray-400 py-2">
                                        该分组暂无预设
                                    </p>
                                    <!-- 组内条目容器：排序模式下 pointer-list-sortable 按此容器
                                         绑定拖拽（EntryListRow 与世界书同款，行铺在组卡白底上，
                                         无块内边框）。 -->
                                    <div :id="'preset-items-' + group.id">
                                        <entry-list-row v-for="(item, index) in group.presets" :key="item.preset.name + index"
                                            :name="item.preset.name || '未命名预设'"
                                            :meta="(item.preset.content || '').length + ' 字'"
                                            :chip-label="getPresetRoleDisplayLabel(item.preset)"
                                            :chip-tone="presetRoleTone(item.preset.role)"
                                            :enabled="item.preset.enabled"
                                            :sort-mode="presetSortGroupId === group.id"
                                            :order-number="index + 1"
                                            @open="editPreset(item.index)"
                                            @toggle="item.preset.enabled = $event.target.checked" />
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
import { computed, inject, nextTick, onBeforeUnmount, ref, watch } from "vue";
import SettingsPageHeader from "../common/SettingsPageHeader.vue";
import PresetExportModal from "./PresetExportModal.vue";
import EntryListRow from "../common/EntryListRow.vue";
import { RPHubCustomSelect as CustomSelect } from "../../modules/ui-select.mjs";
import { motionDuration } from "../../modules/motion-preference.mjs";
import { createPointerListSortable } from "../../modules/pointer-list-sortable.mjs";
import { normalizePresetRole } from "../../modules/utils.mjs";
import { useEntryListSort } from "../../composables/useEntryListSort.mjs";
// Split from WorldInfoPanel.vue (2026-11-28, audit #9): this modal belongs
// to its own domain; all state and handlers still come from the shared
// app context, so behavior is unchanged.
export default {
  components: { SettingsPageHeader, PresetExportModal, EntryListRow },
  setup() {
    const ctx = inject("appContext");
    const app = ctx || {};

    // 手风琴展开状态：分组默认全部收纳（含默认预设组），展开状态仅存本会话
    const openGroupIds = ref(new Set());
    const isGroupOpen = (id) => openGroupIds.value.has(id);
    const toggleGroup = (id) => {
      // Sort mode locks the accordion: the sorted group must stay expanded
      // (a collapse mid-sort would orphan the drag binding), and no other
      // group should fold or unfold while the mode is active.
      if (presetSortGroupId.value) return;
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

    // —— 组内条目排序（entry-list redesign A，2026-12-31；R2 按组入口）——
    // 旧双轨（移动端 ▲▼ + 桌面 Sortable）被显式排序模式取代：模式把拖拽与
    // 滚动的意图分开（2026-12-06 触屏冲突的根因），引擎在
    // pointer-list-sortable.mjs。入口是每组体动作行里的排序键（顶栏全局
    // 排序在多组下有歧义），一次只排序一个分组。
    // Back-button rules shared with the other entry lists (2027-01-01):
    // Back leaves sort mode instead of the page, asks before discarding a
    // changed order, and never resumes sort mode on re-entry.
    const presetSort = useEntryListSort({
      list: app.presets,
      view: 'presets',
      currentView: app.currentView,
      showVueConfirmModal: app.showVueConfirmModal,
      saveData: app.saveData
    });
    const presetSortGroupId = presetSort.target;
    const presetSortActive = presetSort.active;
    const completePresetSortMode = () => presetSort.completeSort();
    const onHeaderBack = () => {
      if (presetSort.active.value) {
        presetSort.requestExit();
        return;
      }
      app.goBack?.();
    };
    /** @type {{ destroy: () => void }[]} */
    let presetSorters = [];
    const destroyPresetSorters = () => {
      presetSorters.forEach(sorter => sorter.destroy());
      presetSorters = [];
    };
    const bindPresetSorters = () => {
      const groupId = presetSortGroupId.value;
      if (!groupId) return;
      const container = document.getElementById('preset-items-' + groupId);
      if (!container) return;
      presetSorters.push(createPointerListSortable({
        container,
        animationMs: motionDuration(180),
        onReorder: (fromPos, toPos) => reorderPresetInGroup(groupId, fromPos, toPos)
      }));
    };
    const enterPresetSortMode = (groupId) => {
      exitGroupDeleteMode();
      // The button lives in the group's expanded body, so the group is open;
      // mark it anyway in case the state drifts. The accordion stays locked
      // (toggleGroup guard) until the mode ends.
      const next = new Set(openGroupIds.value);
      next.add(groupId);
      openGroupIds.value = next;
      presetSort.enterSort(groupId);
    };
    // Rebinding keys off the view too: the panel stays mounted while hidden,
    // and a v-if re-mount gives each container a fresh DOM node.
    watch([presetSortGroupId, () => app.currentView?.value], ([groupId, view]) => {
      destroyPresetSorters();
      if (groupId && view === 'presets') nextTick(bindPresetSorters);
    });
    onBeforeUnmount(destroyPresetSorters);

    const presetRoleTone = (role) => {
      const normalized = normalizePresetRole(role);
      if (normalized === 'user') return 'green';
      if (normalized === 'assistant') return 'purple';
      return 'red';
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
      presetSortGroupId,
      presetSortActive,
      completePresetSortMode,
      onHeaderBack,
      enterPresetSortMode,
      presetRoleTone,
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
