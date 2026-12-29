<template>
    <!-- Provider pane of the API 连接与服务 page (2026-12-26 model pool).
         One column on phones (provider list ⇄ drill-in detail), list and
         sticky detail side by side from md up. Reads the useProviderPane
         composable through the narrowed "providerPane" context the page
         provides; nothing here injects appContext. -->
    <div class="mp-pane">
        <div class="mp-grid">
            <aside v-show="pane.isWide || !pane.detailOpen" class="mp-side">
                <div class="apiw-section-row">
                    <h3 class="settings-group-caption">供应商 <small class="mp-count">{{ pane.rows.length }} 个已添加</small></h3>
                    <button type="button" class="mp-link" @click="pane.openAddProvider()">添加</button>
                </div>
                <!-- Rows stagger in once per session (motion plan P4). -->
                <div class="apiw-card mp-list" :class="{ 'stagger-batch': staggerOpen }" role="list" aria-label="已添加的供应商"
                    @animationend="endStaggerOnLast($event)" @animationstart.capture="endStaggerOnStart">
                    <button v-for="(row, i) in pane.rows" :key="row.id" type="button" role="listitem"
                        :style="{ '--stagger-i': i }"
                        :class="['mp-row', { 'is-on': pane.isWide && row.id === pane.detail?.id }]"
                        :aria-current="pane.isWide && row.id === pane.detail?.id ? 'true' : undefined"
                        @click="onRowClick(row)"
                        @pointerdown="onPressStart($event, row)" @pointermove="onPressMove"
                        @pointerup="cancelPress" @pointercancel="cancelPress" @pointerleave="cancelPress"
                        @contextmenu.prevent="onContextMenu($event, row)">
                        <span class="mp-ava" aria-hidden="true">
                            <svg v-if="!row.builtin" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
                                    d="M12 2a10 10 0 100 20 10 10 0 000-20zM2 12h20M12 2c2.5 2.7 4 6.2 4 10s-1.5 7.3-4 10c-2.5-2.7-4-6.2-4-10s1.5-7.3 4-10z"></path>
                            </svg>
                            <template v-else>{{ row.name.charAt(0) }}</template>
                        </span>
                        <span class="mp-meta">
                            <span class="mp-name">{{ row.name }}<small v-if="!row.builtin && !row.name.startsWith('自定义')" class="mp-badge">自定义</small></span>
                            <span class="mp-sub">{{ row.sub }}</span>
                        </span>
                        <span :class="['mp-dot', row.dot]" aria-hidden="true"></span>
                        <svg class="mp-chev" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 5l7 7-7 7"></path>
                        </svg>
                    </button>
                    <div v-if="!pane.rows.length" class="mp-empty mp-empty--tight">
                        <b>还没有供应商</b>
                        <p>点「添加」接入一个内置供应商或 OpenAI 兼容接口。</p>
                    </div>
                </div>

                <!-- Which pool entries the two non-chat services call -->
                <div class="apiw-section-row">
                    <h3 class="settings-group-caption">服务绑定</h3>
                </div>
                <div class="apiw-card">
                    <button type="button" class="mp-row" @click="pane.openBinding('visionModel')">
                        <span class="mp-meta">
                            <span class="mp-name">识图模型</span>
                            <span class="mp-sub">发送图片时生成描述</span>
                        </span>
                        <span class="mp-val">{{ pane.visionBindingLabel }}</span>
                        <svg class="mp-chev" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 5l7 7-7 7"></path>
                        </svg>
                    </button>
                    <button type="button" class="mp-row" @click="pane.openBinding('memoryClassicModel')">
                        <span class="mp-meta">
                            <span class="mp-name">记忆模型</span>
                            <span class="mp-sub">账本总结与整理</span>
                        </span>
                        <span class="mp-val">{{ pane.memoryBindingLabel }}</span>
                        <svg class="mp-chev" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 5l7 7-7 7"></path>
                        </svg>
                    </button>
                    <!-- 当前聊天模型容量（2026-12-29 维护者改版）：行内输入
                         （单位 K），默认填自动探测值（探测不出 256K），清空
                         回到自动；来源字样去掉，小字为当前聊天模型名。 -->
                    <div class="mp-row" aria-label="当前聊天模型容量">
                        <span class="mp-meta min-w-0">
                            <span class="mp-name">当前聊天模型容量（K）</span>
                            <small class="mp-sub block truncate max-w-[75%]" :title="pane.currentChatModelName">{{ pane.currentChatModelName || '—' }}</small>
                        </span>
                        <span class="flex-none inline-flex items-center gap-1">
                            <input class="mp-input w-16 px-2 py-1 text-right text-sm" inputmode="numeric"
                                :value="pane.chatCapacityDraft" autocomplete="off"
                                aria-label="当前聊天模型容量，单位 K"
                                @input="pane.onChatCapacityInput($event)"
                                @keydown.enter="pane.saveChatCapacity()"
                                @blur="pane.saveChatCapacity()">
                            <span class="text-[11px] text-gray-400 font-bold">K</span>
                        </span>
                    </div>
                </div>
            </aside>

            <section v-show="pane.isWide || pane.detailOpen" class="mp-main" aria-label="供应商详情">
                <!-- Phone drill-in title bar -->
                <div v-if="!pane.isWide" class="mp-dbar">
                    <button type="button" class="mp-ibtn" title="返回" aria-label="返回供应商列表" @click="pane.closeDetail()">
                        <svg fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M10 19l-7-7m0 0l7-7m-7 7h18"></path>
                        </svg>
                    </button>
                    <span class="mp-dbar-title">{{ pane.detail?.name }}</span>
                    <button v-if="pane.detail" type="button" class="mp-ibtn" title="更多" aria-label="更多操作" @click="openMenuAt($event, pane.detail)">
                        <svg fill="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                            <circle cx="5" cy="12" r="1.7"></circle>
                            <circle cx="12" cy="12" r="1.7"></circle>
                            <circle cx="19" cy="12" r="1.7"></circle>
                        </svg>
                    </button>
                </div>
                <api-provider-detail></api-provider-detail>
            </section>
        </div>

        <!-- Provider menu: 重命名 + 移除 (two-tap confirm). Long-press on
             touch, right-click with a mouse. Teleported to body: a
             position:fixed menu inside the scroller gets clipped by the
             Android WebView (device 2026-12-01). -->
        <teleport to="body">
            <transition name="rph-chipmenu-fade">
                <div v-if="pane.menu" class="apiw-menu-backdrop" @pointerdown="pane.closeMenu" @contextmenu.prevent="pane.closeMenu"></div>
            </transition>
            <transition name="rph-chipmenu">
                <div v-if="pane.menu" class="apiw-chip-menu"
                    :class="{ 'is-flip-x': pane.menu.flipX, 'is-flip-y': pane.menu.flipY }"
                    :style="{ left: pane.menu.x + 'px', top: pane.menu.y + 'px' }" @contextmenu.prevent>
                    <button type="button" class="apiw-menu-item" style="--item-i: 0" @click="pane.menuRename()">重命名</button>
                    <button v-if="pane.menu.removable" type="button" style="--item-i: 1"
                        :class="['apiw-menu-item is-danger', { 'is-armed': pane.menu.armed }]" @click="pane.menuRemove()">
                        {{ pane.menu.armed ? '确认移除' : '移除' }}
                    </button>
                    <p v-if="pane.menu.removable && pane.menu.armed && pane.menu.wipes" class="apiw-menu-note">
                        Key{{ pane.menu.modelCount ? ` 与 ${pane.menu.modelCount} 个模型` : '' }}会一并删除
                    </p>
                </div>
            </transition>
        </teleport>

        <!-- Sheets. Forms (添加模型 / 编辑模型 / 重命名) ignore backdrop
             taps: a stray tap must not drop a typed-in name. -->
        <teleport to="body">
            <transition name="rph-modal">
                <div v-if="pane.sheet" class="mp-sheet-wrap" @contextmenu.prevent>
                    <div class="mp-scrim" @pointerdown="onScrim"></div>
                    <div class="mp-sheet rph-modal-panel" role="dialog" aria-modal="true" :aria-label="sheetTitle">
                        <div class="mp-sh-head">
                            <b>{{ sheetTitle }}</b>
                            <button v-if="pane.sheet === 'addModel'" type="button" class="mp-ibtn"
                                title="重新获取模型列表" aria-label="重新获取模型列表" @click="pane.refreshCatalog()">
                                <svg fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
                                        d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15"></path>
                                </svg>
                            </button>
                            <button type="button" class="mp-ibtn" title="关闭" aria-label="关闭" @click="pane.closeSheet()">
                                <svg fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12"></path>
                                </svg>
                            </button>
                        </div>

                        <template v-if="pane.sheet === 'addProvider'">
                            <p class="mp-sh-note">从内置目录选择，或接入任何 OpenAI 兼容接口。</p>
                            <div class="mp-sh-body">
                                <button v-for="row in pane.addRows" :key="row.id" type="button" class="mp-row" @click="pane.addBuiltin(row)">
                                    <span class="mp-ava" aria-hidden="true">{{ row.name.charAt(0) }}</span>
                                    <span class="mp-meta">
                                        <span class="mp-name">{{ row.name }}</span>
                                        <span class="mp-sub">{{ row.sub }}</span>
                                    </span>
                                    <svg class="mp-plus" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                                        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 5v14M5 12h14"></path>
                                    </svg>
                                </button>
                                <p v-if="!pane.addRows.length" class="mp-sh-empty">内置供应商都已添加。</p>
                                <button type="button" class="mp-row" @click="pane.addCustom()">
                                    <span class="mp-ava mp-ava--brand" aria-hidden="true">
                                        <svg fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 5v14M5 12h14"></path>
                                        </svg>
                                    </span>
                                    <span class="mp-meta">
                                        <span class="mp-name">自定义</span>
                                        <span class="mp-sub">OpenAI 兼容 · 中转站、局域网</span>
                                    </span>
                                    <svg class="mp-plus" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                                        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 5v14M5 12h14"></path>
                                    </svg>
                                </button>
                            </div>
                        </template>

                        <template v-else-if="pane.sheet === 'addModel'">
                            <label class="mp-srch">
                                <svg fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"></path>
                                </svg>
                                <input v-model="pane.addQuery" type="text" placeholder="搜索模型" autocomplete="off" aria-label="搜索模型">
                            </label>
                            <p :class="['mp-sh-note', { 'is-warn': !pane.detail?.hasKey }]">
                                {{ pane.catalogFetched ? '来自供应商 /models 接口，勾选即加入模型池' : '接口还没有返回模型列表，也可以在下方手动输入' }}
                            </p>
                            <div class="mp-sh-body">
                                <div v-if="pane.modelsLoading" class="mp-skel-list">
                                    <div v-for="n in 5" :key="n" class="mp-skel"></div>
                                </div>
                                <template v-else>
                                    <div v-if="pane.pooledRows.length" class="mp-group">已在模型池</div>
                                    <button v-for="row in pane.pooledRows" :key="row.id" type="button" class="mp-crow"
                                        role="checkbox" aria-checked="true" @click="pane.toggleCatalog(row.id)">
                                        <span class="mp-cb is-on" aria-hidden="true">
                                            <svg fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="3" d="M5 13l4 4L19 7"></path>
                                            </svg>
                                        </span>
                                        <span class="mp-cmeta">
                                            <b :class="{ 'is-mono': !row.alias }">{{ row.label }}</b>
                                            <small v-if="row.alias" class="is-mono">{{ row.id }}</small>
                                        </span>
                                    </button>
                                    <div v-if="pane.catalogRows.length" class="mp-group">可添加</div>
                                    <button v-for="row in pane.catalogRows" :key="row.id" type="button" class="mp-crow"
                                        role="checkbox" aria-checked="false" @click="pane.toggleCatalog(row.id)">
                                        <span class="mp-cb" aria-hidden="true">
                                            <svg fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="3" d="M5 13l4 4L19 7"></path>
                                            </svg>
                                        </span>
                                        <span class="mp-cmeta"><b class="is-mono">{{ row.id }}</b></span>
                                    </button>
                                    <div v-if="pane.addEmpty" class="mp-empty mp-empty--tight">
                                        <b>没有匹配的模型</b>
                                        <p>{{ pane.addQuery ? '没有找到包含该关键词的模型或别名。' : '这个供应商还没有返回模型，可以在下方手动输入。' }}</p>
                                    </div>
                                </template>
                            </div>
                            <div class="mp-sh-foot">
                                <input ref="manualInput" v-model="pane.manualDraft" type="text" class="mp-input"
                                    placeholder="手动输入模型名，回车添加" autocomplete="off" autocapitalize="none" autocorrect="off" spellcheck="false"
                                    aria-label="手动输入模型名" @keydown="onSheetKey($event, pane.submitManual)">
                                <button type="button" class="mp-btn bg-gray-100 text-gray-700" @click="pane.submitManual()">添加</button>
                            </div>
                        </template>

                        <template v-else-if="pane.sheet === 'editModel' && pane.editingModel">
                            <div class="mp-sh-body">
                                <label class="mp-flabel" for="mp-alias">显示名称</label>
                                <input id="mp-alias" ref="aliasInput" v-model="pane.aliasDraft" type="text" class="mp-input"
                                    placeholder="留空则显示模型 ID" autocomplete="off" @keydown="onSheetKey($event, pane.saveAlias)">
                                <p class="mp-help">输入框与选择列表里显示这个名字，请求仍使用模型 ID。</p>
                                <div class="mp-frow">
                                    <span class="mp-cmeta"><b>视觉模型</b><small>识图时优先选它</small></span>
                                    <label class="mp-sw">
                                        <input type="checkbox" :checked="pane.editingModel.vision" class="settings-toggle-input sr-only"
                                            aria-label="视觉模型" @change="pane.toggleEditingVision()">
                                        <span class="relative inline-flex flex-none items-center"><span class="settings-toggle settings-toggle--compact settings-toggle--solid"></span></span>
                                    </label>
                                </div>
                                <!-- 上下文容量（容量时代，方案 v2 §3.1）：模型池条目
                                     是唯一编辑入口；K 单位整数，留空恢复自动/默认。 -->
                                <div class="mt-3">
                                    <label class="mp-flabel" for="mp-capacity">上下文容量（K）</label>
                                    <input id="mp-capacity" v-model="pane.capacityDraft" type="text" class="mp-input" inputmode="numeric"
                                        placeholder="留空则自动（探测或默认 256K）" autocomplete="off" autocapitalize="none" autocorrect="off" spellcheck="false"
                                        aria-label="上下文容量，单位 K" @keydown="onSheetKey($event, pane.saveCapacity)">
                                    <p v-if="pane.capacityError" class="mp-help text-red-600">{{ pane.capacityError }}</p>
                                    <p v-else class="mp-help">模型的总上下文窗口（输入 + 输出），不确定时按模型规格填写；80% 起自动收缩。</p>
                                </div>
                                <div class="mp-frow">
                                    <span class="mp-cmeta"><b>生效容量</b><small>{{ pane.editingCapacityLabel }}</small></span>
                                    <button v-if="pane.editingHasOverride" type="button"
                                        class="mp-btn bg-gray-100 text-gray-700" @click="pane.clearCapacityOverride()">恢复自动</button>
                                </div>
                                <div class="mp-frow">
                                    <span class="mp-cmeta"><b>上下文窗口</b><small>{{ pane.editingModel.contextWindow ? '接口提供' : '接口未提供' }}</small></span>
                                    <span class="mp-val">{{ pane.editingModel.contextWindow || '—' }}</span>
                                </div>
                            </div>
                            <div class="mp-sh-foot mp-sh-foot--start">
                                <button type="button" class="mp-btn bg-red-50 text-red-600" @click="pane.removeEditingModel()">从模型池移除</button>
                            </div>
                        </template>

                        <template v-else-if="pane.sheet === 'rename'">
                            <div class="mp-sh-body">
                                <label class="mp-flabel" for="mp-rename">供应商名称</label>
                                <input id="mp-rename" ref="renameInput" v-model="pane.renameDraft" type="text" class="mp-input" maxlength="24"
                                    autocomplete="off" @keydown="onSheetKey($event, pane.saveRename)">
                            </div>
                            <div class="mp-sh-foot mp-sh-foot--end">
                                <button type="button" class="mp-btn bg-gray-100 text-gray-700" @click="pane.closeSheet()">取消</button>
                                <button type="button" class="mp-btn bg-primary-600 hover:bg-primary-700 text-white" @click="pane.saveRename()">保存</button>
                            </div>
                        </template>
                    </div>
                </div>
            </transition>
        </teleport>
    </div>
</template>

<script>
import { computed, inject, nextTick, onBeforeUnmount, ref, watch } from "vue";
import { endStaggerWindow, staggerWindowOpen } from "../../modules/stagger-entrance.mjs";
import ApiProviderDetail from "./ApiProviderDetail.vue";

const LONG_PRESS_MS = 500;
// Finger slop before a press stops being a long-press candidate.
const PRESS_SLOP_PX = 8;

export default {
  components: { ApiProviderDetail },
  setup() {
        // The reactive useProviderPane instance, provided by ApiConfigPage.vue.
        const pane = inject("providerPane");


        // Stagger runs once per surface ("api-chips", motion plan P4). The
        // window closes when the last row finishes (animationend) or via the
        // 700ms fallback scheduled when the batch actually starts animating.
        const staggerOpen = ref(staggerWindowOpen('api-chips'));
        let staggerTimer = 0;
        const endStagger = () => {
            if (!staggerOpen.value) return;
            clearTimeout(staggerTimer);
            staggerOpen.value = false;
            endStaggerWindow('api-chips');
        };
        const endStaggerOnStart = () => {
            if (!staggerOpen.value || staggerTimer) return;
            staggerTimer = setTimeout(endStagger, 700);
        };
        const endStaggerOnLast = (event) => {
            if (!staggerOpen.value || !event.currentTarget) return;
            const children = event.currentTarget.children;
            if (children.length && event.target === children[children.length - 1]) endStagger();
        };

        // Long-press opens the provider menu on touch; a mouse right-clicks.
        // The click that follows a long-press must not also open the row.
        let pressTimer = 0;
        let pressOrigin = null;
        let suppressClick = false;
        const cancelPress = () => {
            if (pressTimer) { clearTimeout(pressTimer); pressTimer = 0; }
            pressOrigin = null;
        };
        const onPressStart = (event, row) => {
            suppressClick = false;
            if (event.pointerType === 'mouse' || event.button !== 0) return;
            cancelPress();
            pressOrigin = { x: event.clientX, y: event.clientY };
            pressTimer = setTimeout(() => {
                pressTimer = 0;
                suppressClick = true;
                pane.openMenu(row, pressOrigin.x, pressOrigin.y);
            }, LONG_PRESS_MS);
        };
        const onPressMove = (event) => {
            if (pressOrigin && Math.hypot(event.clientX - pressOrigin.x, event.clientY - pressOrigin.y) > PRESS_SLOP_PX) cancelPress();
        };
        const onRowClick = (row) => {
            cancelPress();
            if (suppressClick) { suppressClick = false; return; }
            pane.onRowTap(row);
        };
        // Touch long-presses already open the menu; a contextmenu event from
        // a finger would only re-open it a second time.
        const onContextMenu = (event, row) => {
            if (event.pointerType && event.pointerType !== 'mouse') return;
            pane.openMenu(row, event.clientX, event.clientY);
        };
        const openMenuAt = (event, row) => {
            const rect = event.currentTarget?.getBoundingClientRect?.();
            if (!rect) return;
            pane.openMenu(row, rect.right - 150, rect.bottom + 4);
        };
        onBeforeUnmount(cancelPress);

        // Sheets
        const sheetTitle = computed(() => ({
            addProvider: '添加供应商',
            addModel: `添加模型 · ${pane.detail?.name || ''}`,
            editModel: '编辑模型',
            rename: '重命名'
        }[pane.sheet] || ''));
        // Only the catalogue sheet (no draft to lose) dismisses on the scrim.
        const onScrim = () => {
            if (pane.sheet === 'addProvider') pane.closeSheet();
        };
        // Enter commits and Escape closes, but never mid-composition: the
        // IME's own Enter must go to the candidate list (captureInput=false).
        const onSheetKey = (event, action) => {
            if (event.isComposing || event.keyCode === 229) return;
            if (event.key === 'Enter') {
                event.preventDefault();
                action();
            } else if (event.key === 'Escape') {
                event.preventDefault();
                pane.closeSheet();
            }
        };
        // Rename and alias editing start with the text selected; the manual
        // model-name box only takes focus when the user asked for it, so the
        // keyboard stays closed while browsing the catalogue.
        const manualInput = ref(null);
        const aliasInput = ref(null);
        const renameInput = ref(null);
        watch(() => pane.sheet, async (name) => {
            if (!name) return;
            await nextTick();
            const target = name === 'rename' ? renameInput.value
                : name === 'editModel' ? aliasInput.value
                    : (name === 'addModel' && pane.focusManual) ? manualInput.value
                        : null;
            if (target) {
                target.focus();
                target.select?.();
            }
        });

        return {
            pane,
            staggerOpen,
            endStaggerOnStart,
            endStaggerOnLast,
            onPressStart,
            onPressMove,
            cancelPress,
            onRowClick,
            onContextMenu,
            openMenuAt,
            sheetTitle,
            onScrim,
            onSheetKey,
            manualInput,
            aliasInput,
            renameInput
        };
    }
};
</script>
