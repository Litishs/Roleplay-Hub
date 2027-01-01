<template>
  <div class="segmented-switch" :class="[countClass, sizeClass]" role="group">
    <div class="segmented-switch__indicator" :class="positionClass"></div>
    <button v-for="(option, index) in normalized" :key="option.value" type="button"
      class="segmented-switch__option" :class="{ 'is-active': index === selectedIndex }"
      :aria-pressed="index === selectedIndex"
      @click="$emit('update:modelValue', option.value)">
      <slot name="option" :option="option" :active="index === selectedIndex">{{ option.label }}</slot>
    </button>
  </div>
</template>

<script>
// Design-system vocabulary (2027-01-01). One sliding thumb for an exclusive
// choice — state is shown by position, never by pill chips. Renders the
// long-standing segmented-switch classes so styles.css keeps owning the look;
// the thumb position is derived from the selected index, so no caller
// hand-computes is-right / is-position-n again. 2-4 options only: the thumb
// width and offset CSS exists for exactly those counts.
//
// Props/emits only — no appContext. `options` items are { value, label } (a
// bare string is shorthand for both); values may be strings, numbers or
// booleans. Extra classes and aria-label fall through to the single root, so
// keep this template single-root (no top-level comment node).
export default {
  name: 'SegmentedControl',
  props: {
    options: { type: Array, required: true },
    modelValue: { type: [String, Number, Boolean], default: undefined },
    // '' | 'compact' | 'slim' — the two size variants styles.css defines.
    size: { type: String, default: '' },
    // Keys to read off each option when the caller's list is shaped differently
    // (e.g. storage filters use { id, label }).
    valueKey: { type: String, default: 'value' },
    labelKey: { type: String, default: 'label' }
  },
  emits: ['update:modelValue'],
  computed: {
    normalized() {
      return this.options.map(option => (
        option !== null && typeof option === 'object'
          ? { value: option[this.valueKey], label: option[this.labelKey] }
          : { value: option, label: String(option) }
      ));
    },
    selectedIndex() {
      return this.normalized.findIndex(option => option.value === this.modelValue);
    },
    countClass() {
      const count = this.normalized.length;
      return count === 3 ? 'segmented-switch--three' : count === 4 ? 'segmented-switch--four' : null;
    },
    sizeClass() {
      return this.size ? `segmented-switch--${this.size}` : null;
    },
    // Two options use the is-right offset; three and four use is-position-n.
    positionClass() {
      if (this.selectedIndex < 1) return null;
      return this.normalized.length === 2 ? 'is-right' : `is-position-${this.selectedIndex + 1}`;
    }
  }
};
</script>
