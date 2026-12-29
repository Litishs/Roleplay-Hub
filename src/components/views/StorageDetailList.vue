<template>
    <!-- Single root; falls through data-page-view is NOT applied here (the
         detail sub-view lives inside the storage page, it has no own hook). -->
    <div class="management-view-inner">
        <div class="flex items-center gap-2 mb-2">
            <button type="button" class="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg text-gray-500 active:scale-95 transition-transform"
                aria-label="返回总览" @click="$emit('close')">
                <svg class="w-5 h-5" fill="none" stroke="currentColor" aria-hidden="true" viewBox="0 0 24 24">
                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15 19l-7-7 7-7"></path>
                </svg>
            </button>
            <span class="text-base font-extrabold text-gray-800">{{ title }}</span>
            <span class="ml-auto text-[11px] text-gray-400 tabular-nums">{{ rows.length }} 项 · {{ totalLabel }}</span>
        </div>

        <!-- Sliding segmented control (maintainer ruling 2026-12-29: no
             pill-chip filters — the thumb switch used across the app). -->
        <div class="segmented-switch segmented-switch--three segmented-switch--compact mb-2" role="group" aria-label="筛选">
            <div class="segmented-switch__indicator" :class="{
                'is-position-2': filter === filterOptions[1].id,
                'is-position-3': filter === filterOptions[2].id
            }"></div>
            <button v-for="(option, index) in filterOptions" :key="option.id" type="button"
                class="segmented-switch__option"
                :class="{ 'is-active': filter === option.id }"
                :aria-pressed="filter === option.id"
                @click="setFilter(option.id)">{{ option.label }}</button>
        </div>

        <div class="rounded-xl border border-gray-200 bg-white overflow-hidden">
            <div v-for="row in visibleRows" :key="row.uuid"
                class="flex items-center gap-3 min-h-[56px] px-3 py-2">
                <button type="button" class="w-6 h-6 rounded-full border-2 flex-none inline-flex items-center justify-center transition-colors"
                    :class="isSelected(row.uuid) ? 'border-primary-600 bg-primary-600' : 'border-gray-300'"
                    role="checkbox" :aria-checked="isSelected(row.uuid)" :aria-label="'选择 ' + rowDisplayName(row)"
                    @click="toggleSelect(row.uuid)">
                    <svg v-if="isSelected(row.uuid)" class="w-3.5 h-3.5 text-white" fill="none" stroke="currentColor" aria-hidden="true" viewBox="0 0 24 24">
                        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="3" d="M5 13l4 4L19 7"></path>
                    </svg>
                </button>
                <span class="flex-1 min-w-0">
                    <span class="flex items-baseline gap-2 min-w-0">
                        <b class="text-sm font-bold text-gray-700 truncate">{{ rowDisplayName(row) }}</b>
                        <span v-if="row.orphan" class="flex-none text-[10px] font-extrabold text-red-500 border border-red-500 rounded px-1">角色已删除</span>
                    </span>
                    <small class="block text-[11px] text-gray-400 truncate">{{ rowSubline(row) }}</small>
                </span>
                <span class="flex-none text-sm font-extrabold text-gray-700 tabular-nums">{{ formatBytes(row.bytes) }}</span>
            </div>
            <p v-if="!visibleRows.length" class="px-4 py-6 text-center text-xs text-gray-400">这一类没有内容。</p>
        </div>

        <div v-if="selection.size" class="sticky bottom-0 mt-3 flex items-center gap-3 rounded-xl border border-gray-200 bg-white p-2.5">
            <button type="button" class="min-h-[44px] text-xs font-bold text-gray-500" @click="clearSelection">取消选择</button>
            <button type="button" :disabled="deleting"
                class="ml-auto min-h-[44px] flex-1 max-w-[220px] inline-flex items-center justify-center rounded-xl bg-primary-600 text-white text-sm font-bold disabled:opacity-40 transition-colors"
                @click="confirmDelete">
                {{ deleting ? '正在处理…' : '删除所选 ' + selection.size + ' 项' }}
            </button>
        </div>
    </div>
</template>

<script>
import { computed, ref } from "vue";
import { formatBytes, IDLE_CHAT_DAYS } from "../../modules/storage-stats.mjs";

export default {
    name: "StorageDetailList",
    props: {
        kind: { type: String, required: true }, // 'chats' | 'cards'
        rows: { type: Array, required: true },
        initialFilter: { type: String, default: 'all' },
        deleting: { type: Boolean, default: false }
    },
    emits: ["close", "delete-uuids", "delete-scope"],
    setup(props, { emit }) {
        const filter = ref(props.initialFilter || 'all');
        const selection = ref(new Set());

        const title = computed(() => (props.kind === 'cards' ? '角色卡' : '会话列表'));
        const totalLabel = computed(() => formatBytes(props.rows.reduce((sum, row) => sum + row.bytes, 0)));

        const filterOptions = computed(() => {
            if (props.kind === 'cards') {
                return [
                    { id: 'all', label: '全部' },
                    { id: 'big', label: '超过 1.5 MB' }
                ];
            }
            return [
                { id: 'all', label: '全部' },
                { id: 'orphan', label: '角色已删除' },
                { id: 'idle', label: IDLE_CHAT_DAYS + ' 天未活跃' }
            ];
        });

        const visibleRows = computed(() => {
            let list = [...props.rows];
            if (filter.value === 'orphan') list = list.filter((row) => row.orphan);
            else if (filter.value === 'idle') list = list.filter((row) => !row.orphan && row.idleDays >= IDLE_CHAT_DAYS);
            else if (filter.value === 'big') list = list.filter((row) => row.big);
            return list.sort((a, b) => b.bytes - a.bytes);
        });

        const isSelected = (uuid) => selection.value.has(uuid);
        const toggleSelect = (uuid) => {
            const next = new Set(selection.value);
            if (next.has(uuid)) next.delete(uuid);
            else next.add(uuid);
            selection.value = next;
        };
        const clearSelection = () => { selection.value = new Set(); };
        const setFilter = (id) => { filter.value = id; clearSelection(); };

        const rowDisplayName = (row) => (props.kind === 'cards' || !row.orphan ? row.name : '残留会话 ' + row.uuid.slice(0, 8));
        const rowSubline = (row) => {
            if (props.kind === 'cards') return row.big ? '内嵌设定较长' : '角色卡数据';
            const parts = [row.messages + ' 条消息'];
            if (row.scopes > 1) parts.push('含 ' + row.scopes + ' 个分支');
            if (row.orphan) parts.push('可清理残留数据');
            else if (row.idleDays >= 30) parts.push(row.idleDays + ' 天未活跃');
            return parts.join(' · ');
        };

        const confirmDelete = () => {
            if (!selection.value.size) return;
            const wanted = [...selection.value];
            if (props.kind === 'cards') {
                emit('delete-uuids', wanted);
            } else {
                // Chat rows mix roster rows (whole-character deletes) and
                // orphan residue (scope wipes); split by the orphan flag.
                const roster = props.rows.filter((row) => wanted.includes(row.uuid) && !row.orphan).map((row) => row.uuid);
                const orphan = props.rows.filter((row) => wanted.includes(row.uuid) && row.orphan).map((row) => row.uuid);
                if (roster.length) emit('delete-uuids', roster);
                orphan.forEach((scopeId) => emit('delete-scope', scopeId));
            }
            clearSelection();
        };

        return {
            filter, selection, title, totalLabel, filterOptions, visibleRows,
            isSelected, toggleSelect, clearSelection, setFilter,
            rowDisplayName, rowSubline, confirmDelete, formatBytes
        };
    }
};
</script>
