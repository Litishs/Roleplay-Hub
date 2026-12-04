<template>
    <transition name="rph-modal">
        <div class="fixed inset-0 z-[90] flex items-center justify-center bg-black/50 backdrop-blur-sm p-4">
            <div class="bg-white rounded-xl border border-gray-200 w-full max-w-lg flex flex-col shadow-2xl max-h-[86vh] overflow-hidden rph-modal-panel">
                <div class="p-4 border-b border-gray-100 flex justify-between items-center bg-gray-50/80 backdrop-blur-sm flex-shrink-0">
                    <h3 class="text-lg font-bold text-gray-800">导出预设</h3>
                    <button @click="$emit('close')" aria-label="关闭"
                        class="text-gray-400 hover:text-gray-600 hover:bg-gray-100 p-1 rounded-full transition-all hit-expand [--hit-out:-8px]">
                        <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
                                d="M6 18L18 6M6 6l12 12"></path>
                        </svg>
                    </button>
                </div>

                <div class="p-2 border-b border-gray-100 flex justify-between items-center bg-white flex-shrink-0">
                    <button @click="selectAll" :disabled="totalPresets === 0"
                        class="px-3 py-1.5 text-xs font-bold text-primary-600 hover:bg-primary-50 rounded-lg transition-colors hit-expand [--hit-out:-4px] disabled:opacity-50 disabled:cursor-not-allowed">全选</button>
                    <span class="text-xs text-gray-500">已选: {{ selected.size }} / {{ totalPresets }} 条</span>
                    <button @click="deselectAll" :disabled="selected.size === 0"
                        class="px-3 py-1.5 text-xs font-bold text-gray-500 hover:bg-gray-100 rounded-lg transition-colors hit-expand [--hit-out:-4px] disabled:opacity-50 disabled:cursor-not-allowed">取消全选</button>
                </div>

                <div class="flex-1 overflow-y-auto custom-scrollbar p-2 space-y-2">
                    <div v-for="group in groupRows" :key="group.id"
                        class="rounded-lg border transition-colors"
                        :class="group.state === 'all' ? 'border-primary-200 bg-primary-50/40' : 'border-gray-200 bg-white'">
                        <div class="flex items-center p-3 select-none"
                            :class="group.presets.length ? 'cursor-pointer hover:bg-gray-50 rounded-lg' : 'opacity-60'"
                            @click="group.presets.length && toggleGroupAll(group)">
                            <div class="flex-shrink-0 mr-3">
                                <div :class="['w-6 h-6 rounded border flex items-center justify-center transition-colors',
                                         group.state !== 'none' ? 'bg-primary-600 border-primary-600' : 'bg-white border-gray-300']">
                                    <svg v-if="group.state === 'all'" class="w-4 h-4 text-white" fill="none"
                                        stroke="currentColor" viewBox="0 0 24 24">
                                        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="3"
                                            d="M5 13l4 4L19 7"></path>
                                    </svg>
                                    <svg v-else-if="group.state === 'partial'" class="w-4 h-4 text-white" fill="none"
                                        stroke="currentColor" viewBox="0 0 24 24">
                                        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="3"
                                            d="M5 12h14"></path>
                                    </svg>
                                </div>
                            </div>
                            <div class="flex-1 min-w-0">
                                <div class="flex items-center gap-2 min-w-0">
                                    <span class="font-bold text-gray-800 truncate text-sm">{{ group.name }}</span>
                                    <span v-if="group.builtin"
                                        class="hidden md:inline-flex text-[10px] px-2 py-0.5 rounded-full border font-bold flex-shrink-0 bg-gray-100 text-gray-500 border-gray-300">内置</span>
                                </div>
                                <div class="text-xs text-gray-400">{{ group.presets.length }} 条预设 · 已选 {{ group.selectedCount }}</div>
                            </div>
                            <button v-if="group.presets.length" type="button" @click.stop="toggleExpand(group.id)"
                                :aria-expanded="isExpanded(group.id)"
                                class="flex-shrink-0 p-1.5 rounded-lg text-gray-400 hover:text-gray-600 hover:bg-gray-100 transition-all">
                                <svg :class="{'rotate-180': isExpanded(group.id)}" class="w-5 h-5 transition-transform"
                                    fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
                                        d="M19 9l-7 7-7-7"></path>
                                </svg>
                            </button>
                        </div>
                        <div v-if="isExpanded(group.id)" class="px-2 pb-2 space-y-1.5">
                            <div v-for="item in group.presets" :key="item.index"
                                @click="togglePreset(item.index)"
                                class="flex items-center p-2.5 rounded-lg border cursor-pointer transition-all select-none"
                                :class="selected.has(item.index) ? 'bg-primary-50 border-primary-200' : 'bg-white border-gray-200 hover:border-primary-300'">
                                <div class="flex-shrink-0 mr-3">
                                    <div :class="['w-5 h-5 rounded border flex items-center justify-center transition-colors',
                                             selected.has(item.index) ? 'bg-primary-600 border-primary-600' : 'bg-white border-gray-300']">
                                        <svg v-if="selected.has(item.index)" class="w-3.5 h-3.5 text-white" fill="none"
                                            stroke="currentColor" viewBox="0 0 24 24">
                                            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="3"
                                                d="M5 13l4 4L19 7"></path>
                                        </svg>
                                    </div>
                                </div>
                                <div class="flex-1 min-w-0 truncate text-sm font-medium text-gray-900">{{ item.preset.name }}</div>
                                <span :class="['text-[10px] px-2 py-0.5 rounded-full border font-bold flex-shrink-0',
                                    app.getPresetRoleBadgeClass?.(item.preset)]">
                                    {{ app.getPresetRoleDisplayLabel?.(item.preset) }}
                                </span>
                            </div>
                        </div>
                    </div>
                </div>

                <div class="p-4 border-t border-gray-100 bg-gray-50/80 backdrop-blur-sm flex-shrink-0 space-y-3">
                    <div class="flex gap-2">
                        <button v-for="option in formatOptions" :key="option.value" type="button"
                            @click="format = option.value" :title="option.hint"
                            class="flex-1 px-2 py-2 rounded-lg border text-xs font-bold transition-all"
                            :class="format === option.value
                                ? 'border-primary-600 bg-primary-50 text-primary-700'
                                : 'border-gray-200 bg-white text-gray-600 hover:border-gray-300'">
                            {{ option.label }}
                        </button>
                    </div>
                    <p class="text-xs text-gray-500 -mt-1">{{ formatHint }}</p>
                    <div class="flex justify-end space-x-3">
                        <button @click="$emit('close')" class="modal-secondary-button">取消</button>
                        <button @click="confirmExport" :disabled="selected.size === 0 || exporting"
                            class="px-6 py-2.5 bg-primary-600 hover:bg-primary-700 text-white rounded-xl transition-all shadow-md hover:shadow-lg font-bold text-sm active:scale-95 flex items-center disabled:opacity-50 disabled:cursor-not-allowed">
                            <svg class="w-4 h-4 mr-1.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
                                    d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12"></path>
                            </svg>
                            导出 ({{ selected.size }})
                        </button>
                    </div>
                </div>
            </div>
        </div>
    </transition>
</template>

<script>
import { inject, ref, computed } from "vue";

// Preset export modal (2026-12-04): tree selection (whole groups or single
// presets) plus an export-format picker. Pure UI state lives here; payload
// building runs in src/modules/preset-export.mjs, saving/toasts in
// app.mjs (exportPresetsSelection). Opens from the PresetsPanel header button.
const FORMAT_OPTIONS = [
    { value: 'groups', label: 'RP-Hub 分组 JSON', hint: '本应用完整格式，导入可还原分组、顺序与启用状态' },
    { value: 'sillytavern', label: '酒馆预设 JSON', hint: 'SillyTavern 可直接导入的通用交换格式' },
    { value: 'markdown', label: 'Markdown 文本', hint: '人可读的文本存档，仅用于阅读分享，不能再导入' },
];

export default {
    name: "PresetExportModal",
    emits: ["close"],
    setup(props, { emit }) {
        const ctx = inject("appContext");
        const app = ctx || {};

        const selected = ref(new Set());
        const expandedGroups = ref(new Set());
        const format = ref('groups');
        const exporting = ref(false);

        const allPresets = computed(() => (Array.isArray(app.presets?.value) ? app.presets.value : []));
        const totalPresets = computed(() => allPresets.value.length);

        const groupRows = computed(() => {
            const groups = Array.isArray(app.presetGroups?.value) ? app.presetGroups.value : [];
            return groups.map(group => {
                const presets = allPresets.value
                    .map((preset, index) => ({ preset, index }))
                    .filter(({ preset }) => (preset.group || 'default') === group.id);
                const selectedCount = presets.filter(({ index }) => selected.value.has(index)).length;
                return {
                    ...group,
                    presets,
                    selectedCount,
                    state: selectedCount === 0 ? 'none' : (selectedCount === presets.length ? 'all' : 'partial'),
                };
            });
        });

        const formatHint = computed(() => FORMAT_OPTIONS.find(option => option.value === format.value)?.hint || '');

        const setSelection = (next) => { selected.value = next; };
        const togglePreset = (index) => {
            const next = new Set(selected.value);
            if (next.has(index)) next.delete(index); else next.add(index);
            setSelection(next);
        };
        // Group checkbox click: all → clear, otherwise (none/partial) → select all.
        const toggleGroupAll = (group) => {
            const next = new Set(selected.value);
            const clear = group.state === 'all';
            group.presets.forEach(({ index }) => {
                if (clear) next.delete(index); else next.add(index);
            });
            setSelection(next);
        };
        const selectAll = () => setSelection(new Set(allPresets.value.map((_, index) => index)));
        const deselectAll = () => setSelection(new Set());

        const isExpanded = (id) => expandedGroups.value.has(id);
        const toggleExpand = (id) => {
            const next = new Set(expandedGroups.value);
            if (next.has(id)) next.delete(id); else next.add(id);
            expandedGroups.value = next;
        };

        const confirmExport = async () => {
            if (selected.value.size === 0 || exporting.value) return;
            exporting.value = true;
            try {
                const saved = await app.exportPresetsSelection?.([...selected.value], format.value);
                if (saved) emit('close');
            } finally {
                exporting.value = false;
            }
        };

        return {
            app, groupRows, totalPresets, selected, format, formatHint, exporting,
            formatOptions: FORMAT_OPTIONS,
            togglePreset, toggleGroupAll, selectAll, deselectAll,
            isExpanded, toggleExpand, confirmExport,
        };
    }
};
</script>
