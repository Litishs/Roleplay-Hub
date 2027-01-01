<template>
  <div class="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-2 md:p-3">
    <div class="bg-white rounded-2xl border border-gray-200 w-full flex flex-col shadow-2xl max-h-[94vh] overflow-hidden rph-modal-panel"
      :class="sizeClass" role="dialog" aria-modal="true" :aria-label="title">
      <div class="flex flex-shrink-0 items-center justify-between gap-3 p-4 md:p-5 bg-gray-50/80 backdrop-blur-sm">
        <div class="flex items-center gap-3">
          <div v-if="$slots.icon" class="p-2 bg-primary-50 text-primary-600 rounded-lg">
            <slot name="icon"></slot>
          </div>
          <div>
            <h3 class="text-lg font-bold text-gray-800 leading-tight">{{ title }}</h3>
            <p v-if="subtitle" class="text-xs text-gray-500">{{ subtitle }}</p>
          </div>
        </div>
        <button type="button" class="modal-close-button" aria-label="关闭" @click="$emit('close')">
          <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12"></path>
          </svg>
        </button>
      </div>
      <div class="flex-1 p-6 overflow-y-auto custom-scrollbar bg-gray-50/30" :class="bodyClass">
        <slot></slot>
      </div>
      <div v-if="$slots.footer" class="flex flex-shrink-0 justify-end gap-3 p-4 md:p-5 bg-gray-50/80 backdrop-blur-sm">
        <slot name="footer"></slot>
      </div>
    </div>
  </div>
</template>

<script>
// Design-system vocabulary (2027-01-01): the shell every editor modal shares —
// backdrop, card, titled header with the one close button, scrolling body and
// an optional footer. The header and footer are set apart from the body by
// their tint alone, with no divider lines (maintainer ruling D1: a modal's
// chrome is not a block divider). Callers keep owning visibility and motion:
// wrap it in `<transition name="rph-modal">` and toggle it with v-if, and
// keep the open flag in root scope so the Android back stack sees it.
//
// Slots: default = body; `icon` = the header pictogram (drawn inside the
// standard tile); `footer` = actions, absent when not provided.
// Props/emits only — no appContext.
const SIZES = { sm: 'max-w-md', md: 'max-w-lg', lg: 'max-w-2xl', xl: 'max-w-3xl', wide: 'max-w-4xl' };

export default {
  name: 'ModalShell',
  props: {
    title: { type: String, required: true },
    subtitle: { type: String, default: '' },
    // '' | 'sm' | 'md' | 'lg' | 'xl' | 'wide'
    size: { type: String, default: 'md', validator: value => value in SIZES },
    bodyClass: { type: String, default: '' }
  },
  emits: ['close'],
  computed: {
    sizeClass() {
      return SIZES[this.size];
    }
  }
};
</script>
