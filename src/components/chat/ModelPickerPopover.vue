<template>
    <!-- 「选择模型」: the composer's three-tier menu (2026-12-26 model pool).
         Tier 1 is the provider row (name + 内置/自定义 badge + ›); tapping it
         swaps in the provider list. Tier 2 lists that provider's enabled pool
         entries with a search box. Tier 3 is the 思考强度 slider in the
         footer. Same shape at every width; no "recently used" row. Reads the
         useModelPicker composable through the narrowed "modelPicker" context
         MessageInput.vue provides — never appContext. -->
    <transition enter-active-class="transition-all duration-150 ease-out"
        enter-from-class="opacity-0 translate-y-2 scale-95"
        enter-to-class="opacity-100 translate-y-0 scale-100"
        leave-active-class="transition-all duration-100 ease-in"
        leave-from-class="opacity-100 translate-y-0 scale-100"
        leave-to-class="opacity-0 translate-y-2 scale-95">
        <div v-if="picker.open"
            class="absolute bottom-full right-0 mb-14 z-50 pointer-events-auto transform-gpu origin-bottom-right mp-pop-anchor">
            <!-- Anchored to the whole tool strip (MessageInput re-parented it,
                 2026-12-27): right-0 here is the strip's right edge, so the
                 panel always fits the viewport leftward. It cannot carry a
                 blur: it sits inside the composer dock, an already composited
                 backdrop-filter layer (2026-11-26). It uses the dedicated
                 opaque surface instead. -->
            <div @click.stop class="mp-pop quick-popover-surface border border-gray-200 shadow-xl ring-1 ring-black/5"
                role="dialog" aria-label="选择模型">

                <!-- The tier swap slides instead of snapping (2026-12-27): one
                     keyed wrapper per level, out-in so the lists never overlap. -->
                <transition mode="out-in"
                    enter-active-class="transition-all duration-150 ease-out"
                    enter-from-class="opacity-0 translate-x-3"
                    enter-to-class="opacity-100 translate-x-0"
                    leave-active-class="transition-all duration-100 ease-in"
                    leave-from-class="opacity-100 translate-x-0"
                    leave-to-class="opacity-0 -translate-x-3">

                <!-- Level: choose a provider -->
                <div v-if="picker.level === 'providers'" key="providers" class="mp-pop-body">
                    <div class="mp-pop-tier1">
                        <button type="button" class="mp-pop-back" aria-label="返回模型列表" @click="picker.showModels(picker.providerId)">
                            <svg fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M10 19l-7-7m0 0l7-7m-7 7h18"></path>
                            </svg>
                            <span>选择供应商</span>
                        </button>
                    </div>
                    <div class="mp-pop-main">
                        <div class="mp-group">供应商</div>
                        <button type="button" class="mp-pick"
                            :class="{ 'is-cur': picker.providerId === 'all' }"
                            :aria-current="picker.providerId === 'all' ? 'true' : undefined"
                            @click="picker.showModels('all')">
                            <span class="mp-ava mp-ava--sm" aria-hidden="true">
                                <svg fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
                                        d="M20 7l-8-4-8 4m16 0l-8 4m8-4v10l-8 4m0-10L4 7m8 4v10M4 7v10l8 4"></path>
                                </svg>
                            </span>
                            <span class="mp-meta">
                                <span class="mp-name">全部模型</span>
                                <span class="mp-sub">{{ picker.totalCount }} 个已启用</span>
                            </span>
                            <svg v-if="picker.providerId === 'all'" class="mp-check" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 13l4 4L19 7"></path>
                            </svg>
                        </button>
                        <button v-for="provider in picker.providers" :key="provider.id" type="button" class="mp-pick"
                            :class="{ 'is-cur': picker.providerId === provider.id }"
                            :aria-current="picker.providerId === provider.id ? 'true' : undefined"
                            @click="picker.showModels(provider.id)">
                            <span class="mp-ava mp-ava--sm" aria-hidden="true">{{ provider.name.charAt(0) }}</span>
                            <span class="mp-meta">
                                <span class="mp-name">{{ provider.name }}<small v-if="!provider.builtin" class="mp-badge">自定义</small></span>
                                <span class="mp-sub">{{ provider.count }} 个已启用</span>
                            </span>
                            <svg v-if="picker.providerId === provider.id" class="mp-check" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 13l4 4L19 7"></path>
                            </svg>
                        </button>
                        <div v-if="picker.providers.length === 0" class="mp-empty mp-empty--tight">
                            <b>还没有可用的模型</b>
                            <p>去设置页添加供应商和模型后，会出现在这里。</p>
                        </div>
                    </div>
                    <div class="mp-pop-foot">
                        <button type="button" class="mp-pop-manage" @click="picker.manage()">
                            <svg fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
                                    d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z"></path>
                                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z"></path>
                            </svg>
                            管理模型
                        </button>
                    </div>
                </div>

                <!-- Level: the model list -->
                <div v-else key="models" class="mp-pop-body">
                    <div class="mp-pop-tier1">
                        <button type="button" class="mp-pop-prov" aria-label="切换供应商" @click="picker.showProviders()">
                            <span class="mp-ava mp-ava--sm" aria-hidden="true">
                                <svg v-if="picker.activeProvider.id === 'all'" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
                                        d="M20 7l-8-4-8 4m16 0l-8 4m8-4v10l-8 4m0-10L4 7m8 4v10M4 7v10l8 4"></path>
                                </svg>
                                <template v-else>{{ picker.activeProvider.name.charAt(0) }}</template>
                            </span>
                            <span class="mp-pop-prov-name">{{ picker.activeProvider.name }}</span>
                            <small v-if="picker.activeProvider.id !== 'all'" class="mp-badge">{{ picker.activeProvider.builtin ? '内置' : '自定义' }}</small>
                            <svg class="mp-chev mp-chev--right" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 5l7 7-7 7"></path>
                            </svg>
                        </button>
                    </div>
                    <div class="mp-pop-find">
                        <span class="mp-pop-find-label">模型</span>
                        <label class="mp-srch mp-srch--inline">
                            <svg fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"></path>
                            </svg>
                            <input v-model="picker.query" type="text" placeholder="搜索模型…" autocomplete="off" aria-label="搜索模型">
                        </label>
                    </div>
                    <div class="mp-pop-main">
                        <template v-for="group in picker.groups" :key="group.providerId">
                            <div v-if="picker.providerId === 'all'" class="mp-group">{{ group.name }}</div>
                            <button v-for="model in group.models" :key="model.id" type="button" class="mp-pick"
                                :class="{ 'is-cur': picker.isCurrent(group.providerId, model.id) }"
                                :aria-current="picker.isCurrent(group.providerId, model.id) ? 'true' : undefined"
                                :title="model.id" @click="picker.pick(group.providerId, model.id)">
                                <span class="mp-meta">
                                    <span :class="['mp-name', { 'is-mono': !model.alias }]">{{ model.label }}</span>
                                    <span v-if="model.alias" class="mp-sub is-mono">{{ model.id }}</span>
                                </span>
                                <span v-if="model.vision" class="mp-tag">视觉</span>
                                <svg v-if="picker.isCurrent(group.providerId, model.id)" class="mp-check" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 13l4 4L19 7"></path>
                                </svg>
                            </button>
                        </template>
                        <div v-if="picker.groupCount === 0" class="mp-empty mp-empty--tight">
                            <b>{{ picker.query ? '没有匹配的模型' : '这个供应商还没有启用的模型' }}</b>
                            <p>{{ picker.query ? '没有找到包含该关键词的模型或别名。' : '去设置页添加后，会出现在这里。' }}</p>
                            <button v-if="!picker.query" type="button" class="mp-btn border border-gray-200 bg-white text-gray-700 mp-btn--mini" @click="picker.manage()">去添加</button>
                        </div>
                    </div>
                    <div class="mp-pop-foot">
                        <div class="mp-rg">
                            <div class="mp-rg-top">
                                <span>思考强度</span>
                                <b>{{ picker.effortLabel }}</b>
                            </div>
                            <input v-model.number="picker.effort" type="range" min="0" max="5" step="1" aria-label="思考强度"
                                class="range-pill" :style="{ '--fill': (picker.effort / 5 * 100) + '%' }">
                        </div>
                    </div>
                </div>
                </transition>
            </div>
        </div>
    </transition>
</template>

<script>
import { inject, onBeforeUnmount, watch } from "vue";
import { notifyComposerPopoverOpen, onComposerPopoverOpen } from "../../modules/composer-popovers.mjs";

export default {
  setup() {
    // The reactive useModelPicker instance, provided by MessageInput.vue.
    const picker = inject("modelPicker");
    // 「对话设置」 opening closes this menu and vice versa — the two popovers
    // are exclusive (modules/composer-popovers.mjs, 2026-12-27).
    const unsubscribePopovers = onComposerPopoverOpen((source) => {
        if (source !== 'model-picker') picker.open = false;
    });
    watch(() => picker.open, (value) => {
        if (value) notifyComposerPopoverOpen('model-picker');
    });
    onBeforeUnmount(() => unsubscribePopovers());
    return { picker };
  }
};
</script>
