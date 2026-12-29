// useCapacityUpgradeBanner — one-time context-capacity upgrade notice.
//
// The budget→capacity switch (plan 上下文容量与软阈值方案 v2 §七) changes
// behavior for every upgrading install: the old clamped budget is gone and
// the new per-model capacity (default 256K) takes over. This banner tells
// the user ONCE what the new knob is, shows the currently effective capacity
// with its source, and links to the pool editor where the value lives.
//
// Targeting: legacy installs carry the old settings fields in storage
// (contextTokenBudget / worldInfoTokenBudget); fresh installs never get them
// (they were removed from the defaults), so field presence is the upgrade
// marker — no version flag needed for the split. The one-time flag
// (contextCapacityUpgradeSeen) is persisted with settings. Manual-budget
// users additionally get the "your old knob was retired" line (D6).
//
// Pattern contract: deps-injecting logic factory, no dependency bag (§2.3) —
// settings + capacity getter + view switch only.

import { ref, watch } from 'vue';

const SOURCE_LABELS = { manual: '手动', auto: '自动探测', default: '默认 256K' };

export function useCapacityUpgradeBanner({ settings, currentView, getContextCapacity }) {
    const upgradeBannerVisible = ref(false);
    const upgradeBannerCapacityLabel = ref('');
    const upgradeBannerManualNote = ref(false);

    const maybeShowUpgradeBanner = () => {
        if (upgradeBannerVisible.value) return;
        if (settings.contextCapacityUpgradeSeen === true) return;
        // Upgraded installs are surfaced by the loader as
        // contextCapacityLegacyInstall — the settings key-copy never carries
        // the legacy fields themselves (they are gone from the defaults), so
        // a field-presence check here would classify every upgrading install
        // as fresh (2026-12-29 device finding).
        if (settings.contextCapacityLegacyInstall !== true) {
            settings.contextCapacityUpgradeSeen = true;
            return;
        }
        const capacity = getContextCapacity();
        upgradeBannerCapacityLabel.value =
            `${Math.round(capacity.tokens / 1024)}K（${SOURCE_LABELS[capacity.source] || capacity.source}）`;
        upgradeBannerManualNote.value = settings.contextCapacityLegacyManual === true;
        settings.contextCapacityUpgradeSeen = true;
        upgradeBannerVisible.value = true;
    };

    const dismissUpgradeBanner = () => { upgradeBannerVisible.value = false; };
    const openCapacitySettings = () => {
        upgradeBannerVisible.value = false;
        currentView.value = 'apiconfig';
    };

    // First time the user lands in the chat view (plan: 首次进入聊天页).
    watch(currentView, view => {
        if (view === 'chat') maybeShowUpgradeBanner();
    }, { immediate: true });

    return {
        upgradeBannerVisible,
        upgradeBannerCapacityLabel,
        upgradeBannerManualNote,
        maybeShowUpgradeBanner,
        dismissUpgradeBanner,
        openCapacitySettings
    };
}
