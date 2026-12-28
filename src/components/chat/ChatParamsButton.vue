<template>
    <!-- 「对话设置」 in the composer tool strip (2026-12-26, moved from the chat
         top bar on 2026-12-27): the controls that used to live in the
         composer's quick-settings panel — temperature, streaming, immersive
         mode, the latest-usage bar, the style filter and the per-card status
         dock switch. Reads the narrowed "chatParams" context the root setup
         provides (settings + the three dock members); never appContext. The
         panel raises upwards like the model picker's, and the two are mutually
         exclusive (modules/composer-popovers.mjs). -->
    <div ref="root" class="relative flex items-center" data-chat-params>
        <button type="button" @click="toggle"
            :class="open ? 'text-primary-600' : 'text-gray-500 hover:text-gray-700'"
            class="w-10 h-10 flex items-center justify-center rounded-xl transition-all active:scale-95 hit-expand [--hit-out:-2px]"
            title="对话设置" aria-label="对话设置" :aria-expanded="open ? 'true' : 'false'">
            <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
                    d="M4 6h5m4 0h7M9 4v4M4 12h10m4 0h2m-6-2v4M4 18h3m4 0h9m-13-2v4"></path>
            </svg>
        </button>
        <transition enter-active-class="transition-all duration-150 ease-out"
            enter-from-class="opacity-0 translate-y-2 scale-95"
            enter-to-class="opacity-100 translate-y-0 scale-100"
            leave-active-class="transition-all duration-100 ease-in"
            leave-from-class="opacity-100 translate-y-0 scale-100"
            leave-to-class="opacity-0 translate-y-2 scale-95">
            <div v-if="open" class="absolute bottom-full right-0 mb-14 z-50 w-[min(17.5rem,calc(100vw_-_1.5rem))] pointer-events-auto transform-gpu origin-bottom-right">
                <div @click.stop
                    class="quick-popover-surface border border-gray-200 shadow-xl rounded-2xl p-2.5 flex flex-col gap-2 ring-1 ring-black/5"
                    role="dialog" aria-label="对话设置">
                    <div class="flex justify-between items-center px-1">
                        <span class="text-xs font-bold text-gray-600">对话设置</span>
                    </div>
                    <!-- Temperature: bare section on the panel surface, no card
                         border — spacing does the separating (2026-12-27). -->
                    <div class="px-1">
                        <div class="mb-1 flex items-center justify-between">
                            <span class="text-xs font-bold text-gray-500">温度</span>
                            <span class="text-xs font-mono font-semibold text-gray-500 tabular-nums">
                                {{ Number(params.settings.temperature).toFixed(2) }}</span>
                        </div>
                        <input v-model.number="params.settings.temperature" type="range" min="0"
                            max="1" step="0.01" aria-label="温度"
                            class="range-pill" :style="{ '--fill': (Number(params.settings.temperature || 0) * 100) + '%' }">
                    </div>
                    <!-- Toggles: bare rows, spacing only -->
                    <div class="flex flex-col gap-0.5">
                        <label
                            class="flex cursor-pointer items-center justify-between gap-2 rounded-lg px-1.5 py-1.5 text-xs font-semibold text-gray-600 transition-colors hover:bg-overlay-white/5">
                            <span>流式输出</span>
                            <span class="relative inline-flex flex-none items-center">
                                <input type="checkbox" v-model="params.settings.stream"
                                    class="settings-toggle-input sr-only" aria-label="流式输出">
                                <span class="settings-toggle settings-toggle--compact settings-toggle--solid"></span>
                            </span>
                        </label>
                        <label
                            class="flex cursor-pointer items-center justify-between gap-2 rounded-lg px-1.5 py-1.5 text-xs font-semibold text-gray-600 transition-colors hover:bg-overlay-white/5">
                            <span>沉浸模式</span>
                            <span class="relative inline-flex flex-none items-center">
                                <input type="checkbox" v-model="params.settings.immersiveMode"
                                    class="settings-toggle-input sr-only" aria-label="沉浸模式">
                                <span class="settings-toggle settings-toggle--compact settings-toggle--solid"></span>
                            </span>
                        </label>
                        <label
                            class="flex cursor-pointer items-center justify-between gap-2 rounded-lg px-1.5 py-1.5 text-xs font-semibold text-gray-600 transition-colors hover:bg-overlay-white/5">
                            <span>用量信息</span>
                            <span class="relative inline-flex flex-none items-center">
                                <input type="checkbox" v-model="params.settings.showLatestUsageBar"
                                    class="settings-toggle-input sr-only" aria-label="用量信息">
                                <span class="settings-toggle settings-toggle--compact settings-toggle--solid"></span>
                            </span>
                        </label>
                        <label
                            class="flex cursor-pointer items-center justify-between gap-2 rounded-lg px-1.5 py-1.5 text-xs font-semibold text-gray-600 transition-colors hover:bg-overlay-white/5">
                            <span>文风过滤</span>
                            <span class="relative inline-flex flex-none items-center">
                                <input type="checkbox" v-model="params.settings.styleFilterEnabled"
                                    class="settings-toggle-input sr-only" aria-label="文风过滤">
                                <span class="settings-toggle settings-toggle--compact settings-toggle--solid"></span>
                            </span>
                        </label>
                        <!-- Experimental, per card. Offered only while this card produces
                             cards (or has the dock on), see useStatusDock. The composer's
                             long-press on the dock entry is the other off path. -->
                        <label v-if="params.dockSettingVisible"
                            class="flex cursor-pointer items-start justify-between gap-2 rounded-lg px-1.5 py-1.5 transition-colors hover:bg-overlay-white/5">
                            <span class="flex min-w-0 flex-col gap-0.5 text-xs font-semibold text-gray-600">
                                <span class="flex items-center gap-1.5"><span
                                    class="status-dock-badge">实验性</span>状态栏坞</span>
                                <span class="text-xs font-normal leading-relaxed text-gray-500">把本卡回复里的状态栏收进底部坞条，正文不再被挤走。只对这张卡生效。</span>
                            </span>
                            <span class="relative mt-1 inline-flex flex-none items-center">
                                <input type="checkbox" :checked="params.dockEnabled"
                                    @change="params.toggleDock()"
                                    class="settings-toggle-input sr-only" aria-label="状态栏坞">
                                <span class="settings-toggle settings-toggle--compact settings-toggle--solid"></span>
                            </span>
                        </label>
                    </div>
                </div>
            </div>
        </transition>
    </div>
</template>

<script>
import { inject, onBeforeUnmount, onMounted, ref } from "vue";
import { registerPageOverlay } from "../../modules/page-overlay.mjs";
import { notifyComposerPopoverOpen, onComposerPopoverOpen } from "../../modules/composer-popovers.mjs";

export default {
  setup() {
    // settings plus the three status-dock members, provided by the root setup.
    const params = inject("chatParams");
    const open = ref(false);
    const root = ref(null);
    const toggle = () => {
        const next = !open.value;
        open.value = next;
        // Opening this panel closes the model picker's.
        if (next) notifyComposerPopoverOpen('chat-params');
    };
    // 「选择模型」 opening closes this panel — the two popovers are exclusive.
    const unsubscribePopovers = onComposerPopoverOpen((source) => {
        if (source !== 'chat-params') open.value = false;
    });
    // A press anywhere outside the button and its panel closes the panel
    // (capture phase, so the pressed control still receives its own event).
    const onPointerDown = (event) => {
        if (!open.value || !root.value) return;
        if (root.value.contains(event.target)) return;
        open.value = false;
    };
    // The Android back key closes the panel before it leaves the chat.
    let unregisterOverlay = () => {};
    onMounted(() => {
        document.addEventListener('pointerdown', onPointerDown, true);
        unregisterOverlay = registerPageOverlay([() => open.value, () => { open.value = false; }]);
    });
    onBeforeUnmount(() => {
        document.removeEventListener('pointerdown', onPointerDown, true);
        unregisterOverlay();
        unsubscribePopovers();
    });
    return { params, open, root, toggle };
  }
};
</script>
