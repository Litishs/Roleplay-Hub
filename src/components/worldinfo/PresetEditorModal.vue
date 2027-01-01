<template>
        <transition name="rph-modal">
        <ModalShell v-if="showPresetEditor"
            :title="editingPreset.id !== undefined ? '编辑预设' : '新建预设'"
            :subtitle="getPresetRoleLabel(editingPreset.data)" size="lg" body-class="space-y-6"
            @close="showPresetEditor = false">
            <template #icon>
                <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
                        d="M12 6V4m0 2a2 2 0 100 4m0-4a2 2 0 110 4m-6 8a2 2 0 100-4m0 4a2 2 0 110-4m0 4v2m0-6V4m6 6v10m6-2a2 2 0 100-4m0 4a2 2 0 110-4m0 4v2m0-6V4">
                    </path>
                </svg>
            </template>

            <!-- Body -->
            <div>
                <label class="block text-xs font-bold text-gray-600 uppercase tracking-wide mb-1.5">预设名称</label>
                <input v-model="editingPreset.data.name" type="text"
                    class="w-full bg-white border border-gray-200 rounded-xl px-4 py-2.5 text-gray-800 focus:ring-2 focus:ring-primary-500 focus:border-primary-500 focus:outline-none transition-all shadow-sm font-medium"
                    placeholder="例如：沉浸式叙事">
            </div>
            <div>
                <label class="block text-xs font-bold text-gray-600 uppercase tracking-wide mb-1.5">注入位置</label>
                <custom-select v-model="editingPreset.data.role" :options="presetRoleOptions"
                    button-class="font-medium">
                </custom-select>
            </div>
            <div>
                <label
                    class="block text-xs font-bold text-gray-600 uppercase tracking-wide mb-1.5 flex justify-between">
                    <span>{{ getPresetRoleLabel(editingPreset.data) }}内容</span>
                    <span
                        class="text-[10px] font-normal normal-case bg-gray-100 px-1.5 rounded text-gray-500">{{
                        (editingPreset.data.content || '').length }} 字符</span>
                </label>
                <textarea v-model="editingPreset.data.content" rows="12"
                    class="w-full bg-white border border-gray-200 rounded-xl px-4 py-3 text-gray-800 focus:ring-2 focus:ring-primary-500 focus:border-primary-500 focus:outline-none text-sm shadow-inner leading-relaxed resize-y min-h-[200px]"
                    placeholder="在此输入预设内容..."></textarea>
            </div>

            <!-- Footer -->
            <!-- Rows no longer carry a delete button (entry-list redesign A):
                 the editor owns delete. Close first so the recycle-bin confirm
                 never opens beneath this modal. -->
            <template #footer>
                <RphButton v-if="editingPreset.id !== undefined" variant="danger-ghost" class="mr-auto"
                    @click="deleteEditingPreset">删除预设</RphButton>
                <RphButton @click="showPresetEditor = false">取消</RphButton>
                <RphButton variant="primary" @click="savePreset">
                    <template #icon>
                        <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 13l4 4L19 7">
                            </path>
                        </svg>
                    </template>
                    保存
                </RphButton>
            </template>
        </ModalShell>
        </transition>
</template>

<script>
import { inject } from "vue";
import { RPHubCustomSelect as CustomSelect } from "../../modules/ui-select.mjs";
import ModalShell from "../ui/ModalShell.vue";
import RphButton from "../ui/RphButton.vue";
// Split from WorldInfoPanel.vue (2026-11-28, audit #9): this modal belongs
// to its own domain; all state and handlers still come from the shared
// app context, so behavior is unchanged.
export default {
  components: { CustomSelect, ModalShell, RphButton },
  name: "PresetEditorModal",
  setup() {
    const ctx = inject("appContext");
    const app = ctx || {};

    // Modal delete (entry-list redesign A): close the editor first so the
    // recycle-bin confirm never opens beneath this modal; deletePreset
    // re-confirms on its own. Same flat-array index as editingPreset.id.
    const deleteEditingPreset = () => {
      const id = app.editingPreset?.id;
      app.showPresetEditor.value = false;
      if (typeof id === "number") app.deletePreset?.(id);
    };

    return { ...(ctx || {}), deleteEditingPreset };
  }
};
</script>
