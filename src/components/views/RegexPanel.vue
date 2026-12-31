<template>
            <div v-if="currentView === 'regex' || pageOriginHold.includes('regex')" class="management-view">
                <settings-page-header title="正则" @back="onHeaderBack">
                    <template #icon>
                        <svg class="w-6 h-6 md:w-7 md:h-7 mr-2 text-primary-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M10 20l4-16m4 4l4 4-4 4M6 16l-4-4 4-4"></path>
                        </svg>
                    </template>
                    <template v-if="!regexSortMode">
                        <button @click="openExportModal('regex')" class="settings-icon-button" title="导出">
                            <svg class="w-5 h-5" fill="none" stroke="currentColor"><use href="#icon-export"></use></svg>
                        </button>
                        <label class="settings-icon-button cursor-pointer" title="导入">
                            <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><use href="#icon-import"></use></svg>
                            <input type="file" accept=".json" @change="importRegex" class="hidden">
                        </label>
                        <!-- Sort mode (entry-list redesign A, 2026-12-31): one
                             explicit mode replaces the ▲▼ buttons + desktop-only
                             drag. The sort key sits directly left of the create
                             button (maintainer request, 2027-01-01). -->
                        <button v-if="regexScripts.length > 1" @click="enterRegexSortMode" class="settings-icon-button" title="调整顺序">
                            <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="m3 16 4 4 4-4M7 20V4"></path>
                                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="m21 8-4-4-4 4M17 4v16"></path>
                            </svg>
                        </button>
                        <button @click="createRegex" class="settings-icon-button" title="新建脚本">
                            <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 4v16m8-8H4"></path>
                            </svg>
                        </button>
                    </template>
                    <button v-else type="button" @click="completeRegexSortMode"
                        class="inline-flex items-center rounded-xl bg-primary-600 text-white text-sm font-bold px-4 min-h-[36px] active:scale-95 transition-transform">
                        完成
                    </button>
                </settings-page-header>
                <div v-if="!regexSortMode" class="flex flex-wrap items-center gap-2 mb-4">
                    <span class="text-xs font-medium text-gray-500">美化模板（仅显示层，一键添加为全局正则）：</span>
                    <button v-for="pack in regexStylePacks" :key="pack.id" type="button"
                        @click="applyRegexStylePack(pack.id)"
                        class="px-3 py-1.5 rounded-lg border border-primary-200 bg-primary-50/60 text-primary-700 text-xs font-bold hover:bg-primary-100 transition-colors hit-expand [--hit-out:-4px]">
                        {{ pack.label }}
                    </button>
                </div>
                <div v-if="regexScripts.length === 0"
                    class="flex flex-col items-center justify-center py-12 text-gray-400">
                    <svg class="w-12 h-12 mb-3 opacity-20" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="1.5"
                            d="M4 7.5h16M7.5 3v9m9 0v9M4 16.5h16"></path>
                    </svg>
                    <p class="text-sm font-medium">暂无正则脚本</p>
                    <p class="mt-1 text-xs">点击右上角「新建」添加，或从上方美化模板一键添加。</p>
                </div>
                <template v-else>
                    <p v-if="regexSortMode" class="px-1 pb-2 text-[11px] text-gray-400">
                        按住左侧握把拖动调整顺序，靠近上下边缘自动滚动</p>
                    <!-- One continuous surface, same row anatomy as the world-info
                         list (EntryListRow): browse = name + chip/meta + toggle +
                         chevron; sort mode = grip strip + single-line names. -->
                    <div id="regex-list" class="rounded-xl border border-gray-200 bg-white overflow-hidden">
                        <entry-list-row v-for="(script, index) in regexScripts" :key="script.name + index"
                            :name="script.name || '未命名脚本'"
                            :meta="regexScriptMeta(script)"
                            :chip-label="script.scope === 'global' ? '全局' : '绑定'"
                            :chip-tone="script.scope === 'global' ? 'purple' : 'amber'"
                            :enabled="script.enabled"
                            :sort-mode="regexSortMode"
                            :order-number="index + 1"
                            @open="editRegex(index)"
                            @toggle="script.enabled = $event.target.checked" />
                    </div>
                </template>
            </div>

            <!-- Tools View -->
</template>

<script>
import { inject, nextTick, onBeforeUnmount, watch } from "vue";
import SettingsPageHeader from "../common/SettingsPageHeader.vue";
import EntryListRow from "../common/EntryListRow.vue";
import { createPointerListSortable } from "../../modules/pointer-list-sortable.mjs";
import { motionDuration } from "../../modules/motion-preference.mjs";
import { useEntryListSort } from "../../composables/useEntryListSort.mjs";
// 2026-08-28 Phase 1.6: shared components are declared locally now that the
// app-level global registration workaround has been removed.
// 2027-01-01: the regex list joins the entry-list redesign — shared
// EntryListRow rows + the explicit sort mode with pointer-list-sortable, the
// same wiring as WorldInfoPanel (row edit/delete lives in RegexEditorModal;
// the body row keeps tap-to-edit + inline toggle).
export default {
  components: { SettingsPageHeader, EntryListRow },
  setup() {
    const ctx = inject("appContext");
    const app = ctx || {};

    // Back-button rules shared with the other entry lists (2027-01-01):
    // Back leaves sort mode instead of the page, asks before discarding a
    // changed order, and never resumes sort mode on re-entry.
    const regexSort = useEntryListSort({
      list: app.regexScripts,
      view: 'regex',
      currentView: app.currentView,
      showVueConfirmModal: app.showVueConfirmModal,
      saveData: app.saveData
    });
    const regexSortMode = regexSort.active;
    const enterRegexSortMode = () => regexSort.enterSort();
    const completeRegexSortMode = () => regexSort.completeSort();
    const onHeaderBack = () => {
      if (regexSort.active.value) {
        regexSort.requestExit();
        return;
      }
      app.goBack?.();
    };
    /** @type {{ destroy: () => void } | null} */
    let regexSorter = null;
    const bindRegexSorter = () => {
      const container = document.getElementById('regex-list');
      if (!container) return;
      regexSorter = createPointerListSortable({
        container,
        animationMs: motionDuration(180),
        onReorder: (from, to) => {
          const next = [...app.regexScripts.value];
          const [moved] = next.splice(from, 1);
          next.splice(to, 0, moved);
          app.regexScripts.value = next;
          app.saveData?.();
        }
      });
    };
    // Rebinding keys off the view too: the panel stays mounted while hidden,
    // and a v-if re-mount gives the container a fresh DOM node.
    watch([regexSortMode, () => app.currentView?.value], ([on, view]) => {
      if (regexSorter) { regexSorter.destroy(); regexSorter = null; }
      if (on && view === 'regex') nextTick(bindRegexSorter);
    });
    onBeforeUnmount(() => {
      if (regexSorter) regexSorter.destroy();
      regexSorter = null;
    });

    const regexScriptMeta = (script) => {
      if (!script) return '';
      const pattern = String(script.regex || '').trim();
      if (!pattern) return '无匹配模式';
      return '/' + pattern + '/' + String(script.flags || '');
    };

    return {
      ...(ctx || {}),
      regexSortMode,
      enterRegexSortMode,
      completeRegexSortMode,
      onHeaderBack,
      regexScriptMeta
    };
  }
};
</script>
