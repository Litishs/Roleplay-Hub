<template>
  <button :type="type" :disabled="disabled" :class="classes" @click="$emit('click', $event)">
    <slot name="icon"></slot>
    <slot></slot>
  </button>
</template>

<script>
// Design-system vocabulary (2027-01-01): one recipe per action level, so the
// same level always looks the same. The levels are the maintainer's action
// hierarchy — primary: the one blue action of a screen; secondary: a labelled
// neutral action (filled, never outlined — blocks carry no inner borders);
// ghost: a low-emphasis labelled action; danger: filled red for the
// destructive action of a batch bar or a confirm dialog; danger-ghost: the
// destructive option of a modal footer. Red only marks a step where the user
// has already decided to destroy something.
//
// Props/emits only — no appContext. aria-label, title and extra classes fall
// through to the single root (keep this template single-root). An icon-only
// button MUST carry an aria-label (design-voice rule R2).
const BASE = 'inline-flex items-center justify-center gap-1.5 font-bold whitespace-nowrap transition-all active:scale-95 disabled:opacity-40 disabled:active:scale-100';
const VARIANTS = {
  primary: 'bg-primary-600 hover:bg-primary-700 text-white shadow-sm',
  secondary: 'bg-gray-100 text-gray-700 hover:bg-gray-200',
  ghost: 'text-gray-600 hover:bg-gray-100 hover:text-gray-800',
  danger: 'bg-red-600 hover:bg-red-700 text-white',
  'danger-ghost': 'text-red-600 hover:bg-red-50'
};
// 40px and 32px visuals. Icon-only buttons expand to a 44px hit area through
// the shared .hit-expand utility. The class strings are literal so Tailwind's
// content scan keeps generating them.
const SIZES = { md: 'min-h-[40px] px-4 text-sm rounded-xl', sm: 'min-h-[32px] px-3 text-xs rounded-lg' };
const ICON_SIZES = { md: 'w-10 h-10 rounded-xl hit-expand [--hit-out:-2px]', sm: 'w-9 h-9 rounded-lg hit-expand [--hit-out:-4px]' };

export default {
  name: 'RphButton',
  props: {
    variant: { type: String, default: 'secondary', validator: value => value in VARIANTS },
    size: { type: String, default: 'md', validator: value => value in SIZES },
    iconOnly: { type: Boolean, default: false },
    type: { type: String, default: 'button' },
    disabled: { type: Boolean, default: false }
  },
  emits: ['click'],
  computed: {
    classes() {
      return [BASE, VARIANTS[this.variant], this.iconOnly ? ICON_SIZES[this.size] : SIZES[this.size]];
    }
  }
};
</script>
