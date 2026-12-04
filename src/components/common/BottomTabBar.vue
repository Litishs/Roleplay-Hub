<template>
    <!-- Narrow-screen root navigation (2026-11-23). Wide screens keep the left
         sidebar and detail pages use the whole screen, so the bar only shows on
         the four tab roots. It is an overlay: the tab roots' scroll containers
         carry its footprint as inner bottom clearance, which lets content
         scroll under it and lets it animate without moving the layout.
         The active state lives in the icon itself (2026-11-27): the active
         tab's stroked outline fills with the accent colour and its label goes
         bold — there is no highlight block behind it any more.
         Acrylic, not liquid glass (2026-11-26 review): the refraction read as
         fake at this size and the moving slider cannot carry a blur, so the
         capsule uses the same frosted recipe as the rest of the chrome.
         Continuity spec §2g (2026-12-04): a neutral selected-capsule slides
         behind the icons again, while the 2026-11-27 icon-fill stays the
         active signal. The capsule's transform is pure CSS off the index
         custom property; this component only drives the squash window. -->
    <nav v-show="isTabRootView && !isRootTextFocused" class="bottom-tab-bar rph-glass rph-acrylic" aria-label="主导航">
        <div class="bottom-tab__capsule" :class="{ 'is-traveling': capsuleTraveling }"
            :style="{ '--tab-capsule-index': capsuleIndex }" aria-hidden="true"></div>
        <button v-for="tab in tabs" :key="tab.id" type="button" class="bottom-tab"
            :class="{ 'is-active': activeTab === tab.id }"
            :aria-current="activeTab === tab.id ? 'page' : undefined" :aria-label="tab.label"
            @click="switchTab(tab.id)">
            <span class="bottom-tab__pill">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"
                    stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                    <use v-if="tab.symbol" :href="tab.symbol"></use>
                    <path v-else v-for="(d, index) in tab.icon" :key="index" :d="d"></path>
                </svg>
            </span>
            <span class="bottom-tab__label">{{ tab.label }}</span>
        </button>
    </nav>
</template>

<script>
import { inject, computed, ref, watch, onBeforeUnmount } from "vue";
import { TAB_ORDER } from "../../modules/tab-navigation.mjs";

// Labels and icon paths mirror the sidebar's (SideNav.vue) so a destination
// reads the same in both navigations. The order comes from TAB_ORDER.
const TAB_META = {
    home: {
        label: '会话',
        icon: ['M8 10h.01M12 10h.01M16 10h.01M9 16H5a2 2 0 01-2-2V6a2 2 0 012-2h14a2 2 0 012 2v8a2 2 0 01-2 2h-5l-5 5v-5z']
    },
    workshop: {
        label: '工坊',
        icon: ['M4 5a2 2 0 012-2h3a2 2 0 012 2v3a2 2 0 01-2 2H6a2 2 0 01-2-2V5zm9 0a2 2 0 012-2h3a2 2 0 012 2v3a2 2 0 01-2 2h-3a2 2 0 01-2-2V5zm-9 9a2 2 0 012-2h3a2 2 0 012 2v3a2 2 0 01-2 2H6a2 2 0 01-2-2v-3zm9 0a2 2 0 012-2h3a2 2 0 012 2v3a2 2 0 01-2 2h-3a2 2 0 01-2-2v-3z']
    },
    ext: {
        label: '扩展',
        icon: ['M11 4a2 2 0 114 0v1a1 1 0 001 1h3a1 1 0 011 1v3a1 1 0 01-1 1h-1a2 2 0 100 4h1a1 1 0 011 1v3a1 1 0 01-1 1h-3a1 1 0 01-1-1v-1a2 2 0 10-4 0v1a1 1 0 01-1 1H7a1 1 0 01-1-1v-3a1 1 0 00-1-1H4a2 2 0 110-4h1a1 1 0 001-1V7a1 1 0 011-1h3a1 1 0 001-1V4z']
    },
    settings: {
        label: '设置',
        symbol: '#icon-settings'
    }
};

// Plain data: the tabs never change at runtime, so this need not be reactive.
const tabs = TAB_ORDER.map(id => ({ id, ...TAB_META[id] }));

export default {
  setup() {
    const app = inject("appContext") || {};
    // Capsule travel (continuity spec §2g): the transform is pure CSS driven
    // by the index custom property; this window only toggles the squash
    // keyframe for one tab-switch duration (400ms move + a settling tail).
    // No travel on mount — the capsule starts already in place.
    const capsuleTraveling = ref(false);
    let capsuleTravelTimer = 0;
    watch(() => app.activeTab?.value, () => {
      capsuleTraveling.value = true;
      clearTimeout(capsuleTravelTimer);
      capsuleTravelTimer = setTimeout(() => { capsuleTraveling.value = false; }, 440);
    });
    onBeforeUnmount(() => clearTimeout(capsuleTravelTimer));
    const capsuleIndex = computed(() => Math.max(0, TAB_ORDER.indexOf(app.activeTab?.value)));
    return { ...app, tabs, capsuleTraveling, capsuleIndex };
  }
};
</script>
