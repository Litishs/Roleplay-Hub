<template>
  <!-- Shared entry row for the world-info / preset lists (entry-list redesign,
       plan A, 2026-12-31). Both panels feed the same component so the two
       lists cannot drift apart again. Browse mode: 2-line name + chip meta +
       toggle + chevron, tap opens the editor. Sort mode: single-line rows
       reorder by drag (pointer-list-sortable.mjs). -->
  <div class="entry-sort-row flex items-center gap-3 px-3 py-2"
    :class="sortMode ? 'min-h-[52px]' : 'min-h-[56px] cursor-pointer'"
    @click="!sortMode && $emit('open')">
    <!-- Sort-mode grip strip: touch drags start only here (touch-action:none,
         the rest of the row keeps scrolling); mouse drags start anywhere. -->
    <div v-if="sortMode" class="entry-sort-grip flex items-center gap-1.5 flex-none touch-none pr-1">
      <span class="w-5 text-right text-[11px] font-bold text-gray-400 tabular-nums">{{ orderNumber }}</span>
      <svg class="w-4 h-4 flex-none text-gray-400" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 8h16M4 16h16"></path>
      </svg>
    </div>
    <div class="flex-1 min-w-0">
      <p v-if="sortMode" class="text-sm font-bold truncate" :class="enabled ? 'text-gray-700' : 'text-gray-400'">{{ name }}</p>
      <template v-else>
        <p class="text-sm font-bold leading-snug line-clamp-2" :class="enabled ? 'text-gray-700' : 'text-gray-400'">{{ name }}</p>
        <p class="mt-0.5 flex items-center gap-1.5 min-w-0">
          <span class="flex-none inline-flex items-center gap-1 rounded-full bg-gray-100 px-2 py-0.5 text-[10px] font-bold text-gray-500">
            <span class="w-1.5 h-1.5 rounded-full flex-none" :class="dotClass"></span>{{ chipLabel }}
          </span>
          <span class="flex-1 min-w-0 truncate text-[11px] text-gray-400">{{ meta }}</span>
        </p>
      </template>
    </div>
    <label v-if="!sortMode" class="relative inline-flex items-center cursor-pointer" @click.stop>
      <input type="checkbox" class="settings-toggle-input sr-only" :checked="enabled" @change="$emit('toggle', $event)">
      <div class="settings-toggle"></div>
    </label>
    <svg v-if="!sortMode" class="w-5 h-5 flex-none text-gray-400" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
      <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 5l7 7-7 7"></path>
    </svg>
  </div>
</template>

<script>
// Dot colors are semantic accents on a neutral chip (the 语义浅色块 rule:
// small-area color only, the chip background stays neutral for dark mode).
const DOT_CLASSES = {
  purple: 'bg-purple-500',
  amber: 'bg-amber-500',
  red: 'bg-red-500',
  green: 'bg-green-500',
  blue: 'bg-blue-500',
  gray: 'bg-gray-400'
};

export default {
  name: 'EntryListRow',
  props: {
    name: { type: String, default: '' },
    meta: { type: String, default: '' },
    chipLabel: { type: String, default: '' },
    chipTone: { type: String, default: 'gray' },
    enabled: { type: Boolean, default: true },
    sortMode: { type: Boolean, default: false },
    orderNumber: { type: Number, default: 0 }
  },
  emits: ['open', 'toggle'],
  computed: {
    dotClass() {
      return DOT_CLASSES[this.chipTone] || DOT_CLASSES.gray;
    }
  }
};
</script>
