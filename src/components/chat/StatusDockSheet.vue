<template>
    <!-- Status dock: the per-card home for the cards a reply carries.
         A single root element. Its height is driven frame by frame from
         useStatusDock together with an in-flow spacer under the log, which is
         what pushes the text up instead of covering it, so there is no height
         transition here. At the half and full stops that height is the card's
         own: the sheet is never taller than what it has to show. The handle and
         the title row are the drag surface; the card itself sits in a sandboxed
         frame and never takes the gesture. -->
    <section v-show="statusDockMounted" ref="root" class="status-dock" :data-sheet="statusDockSheet"
        :class="{ 'status-dock--pointer': statusDockUnreadFloor !== null }" aria-label="状态栏坞">
        <div class="status-dock__grab" @pointerdown="statusDockPointerDown" @pointermove="statusDockPointerMove"
            @pointerup="statusDockPointerUp" @pointercancel="statusDockPointerUp"><i aria-hidden="true"></i></div>
        <div class="status-dock__bar" :class="{ 'status-dock__bar--many': floorCompact, 'status-dock__bar--crowded': barCrowded }" @pointerdown="statusDockPointerDown" @pointermove="statusDockPointerMove"
            @pointerup="statusDockPointerUp" @pointercancel="statusDockPointerUp">
            <!-- Floor chip: scrolls the log back to this floor. Three or more cards
                 need the row: the chip then keeps its number and gives up its words. -->
            <button type="button" class="status-dock__floor hit-expand [--hit-out:-4px]"
                :class="{ 'status-dock__floor--compact': floorCompact }" :disabled="floor === null"
                :title="floor === null ? '' : '跳到这一层的正文'"
                :aria-label="floor === null ? '这一层' : `第 ${floorNumber} 层，跳到这一层的正文`"
                @click="jumpStatusDockToFloor(floor)">
                <span class="status-dock__floor-words" aria-hidden="true">第&nbsp;</span><b>{{ floorLabel }}</b><span
                    class="status-dock__floor-words" aria-hidden="true">&nbsp;层</span>
            </button>
            <button type="button" class="status-dock__icon hit-expand [--hit-out:-2px]"
                :class="statusDockPinned !== null ? 'text-primary-600 bg-primary-50' : 'text-gray-500'"
                :aria-pressed="statusDockPinned !== null"
                :title="statusDockPinned !== null ? '取消钉住，回到跟随阅读' : '钉住这一层的卡片'"
                aria-label="钉住" @click="toggleStatusDockPin()">
                <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
                        d="M8 4h8M10 4v6l-2 2v1h8v-1l-2-2V4M12 13v7"></path>
                </svg>
            </button>
            <!-- The floor's cards. Several are switched with tabs, not a horizontal
                 swipe: the card is in a frame, so the gesture never reaches the host.
                 Tab: 36px visual + hit-expand -4px = 44px target; the 8px gap between
                 tabs is the two expansions added, so the hit areas never overlap. -->
            <div class="status-dock__tabs" role="tablist" aria-label="这一层的卡片">
                <button v-for="card in cards" :key="card.id" type="button" role="tab"
                    class="status-dock__tab hit-expand [--hit-out:-4px]"
                    :class="active && card.id === active.id ? 'status-dock__tab--active' : ''"
                    :aria-selected="!!(active && card.id === active.id)" :title="card.label"
                    @click="selectStatusDockCard(card.id)">{{ card.label }}</button>
                <span v-if="!pending && !cards.length" class="status-dock__tab status-dock__tab--single">{{ emptyLabel }}</span>
            </div>
            <span v-if="view.error" class="status-dock__warn" title="这一层的变量分析失败" role="img" aria-label="变量分析失败"></span>
            <!-- Chevron: opens wider, or folds — to half under a tall card, to
                 the bar when the card fits under the half stop. Nothing to open
                 on a floor without a card (statusDockBarOnly). -->
            <button type="button" class="status-dock__icon hit-expand [--hit-out:-2px]" @click="stepStatusDockSheet()"
                :disabled="statusDockBarOnly"
                :title="statusDockStepLabel" :aria-label="statusDockStepLabel">
                <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
                        :d="statusDockSheetFolds ? 'M6 10l6 6 6-6' : 'M6 14l6-6 6 6'"></path>
                </svg>
            </button>
            <button type="button" class="status-dock__icon hit-expand [--hit-out:-2px]" @click="closeStatusDockSheet()"
                title="收起状态栏坞" aria-label="收起状态栏坞">
                <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 6l12 12M6 18L18 6"></path>
                </svg>
            </button>
        </div>
        <div class="status-dock__body">
            <div v-if="pending" class="status-dock__skeleton" role="status">
                <i style="width: 34%"></i><i style="width: 78%"></i><i style="width: 58%"></i>
                <span>{{ pending === 'streaming' ? '生成中…' : '变量分析中…' }}</span>
            </div>
            <!-- The empty branch catches every floor without a card before anything
                 reads active.kind: a render error makes Vue swap the component's
                 root for a comment, and the element mounted after that is never
                 registered (2026-12-13: the sheet silently stayed closed). It
                 shows nothing: such a floor is the bar alone (statusDockBarOnly),
                 and the title row already says it. -->
            <template v-else-if="!active"></template>
            <!-- A panel goes through the same component the log uses; a document the
                 model wrote goes through the same sandboxed frame. -->
            <div v-else-if="active.kind === 'panel'" :key="`${floor}:${active.id}`" class="ui-template-render status-dock__card">
                <ui-template-frame :html="active.html"></ui-template-frame>
            </div>
            <div v-else :key="`${floor}:${active.id}`" class="status-dock__card status-dock__card--frame" :ref="mountFrame"></div>
        </div>
        <!-- Pointer on the top edge: "new card on floor N" (a jump button) or
             "updated" (a status line). The jump button spans the handle strip,
             which grows to 44px while it is shown so the strip is its whole
             target; the status line only floats over the handle. -->
        <button v-if="statusDockUnreadFloor !== null" type="button" class="status-dock__flag"
            :aria-label="`第 ${unreadLabel} 层有新卡，跳过去`" @click="jumpStatusDockToUnread()">
            <span class="status-dock__flag-pill bg-primary-600 text-white">第 {{ unreadLabel }} 层有新卡</span>
        </button>
        <div v-else-if="statusDockFlashUpdated" class="status-dock__flag status-dock__flag--status" role="status">
            <span class="status-dock__flag-pill bg-primary-50 text-primary-700">已更新</span>
        </div>
    </section>
</template>

<script>
import { computed, inject, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { UiTemplateFrame } from "../../modules/ui-template-frame.mjs";
export default {
  components: { UiTemplateFrame },
  setup() {
    const ctx = inject("appContext");
    const dock = ctx || {};
    const view = dock.statusDockView;
    const cards = computed(() => (view ? view.value.cards : []));
    const active = dock.statusDockActiveCard;
    const pending = computed(() => (view ? view.value.pending : null));
    const floor = dock.statusDockCurrentFloor;
    const floorLabel = computed(() => (floor && floor.value !== null ? String(floor.value + 1).padStart(2, "0") : "—"));
    const floorNumber = computed(() => (floor && floor.value !== null ? String(floor.value + 1) : ""));
    // "第 09 层" plus three tabs does not fit a phone's title row: from three
    // cards on, the chip is its number and the tabs get the room. A long name
    // needs that room whatever the count (2026-12-16: a panel named
    // "你的世界·七大高定五页签状态终端" beside a three-character tab read as
    // "你的世..." — the chip's words had the room). A CJK character is a full
    // unit, anything else half.
    const labelUnits = (label) => [...String(label || '')].reduce((sum, ch) => sum + (ch.charCodeAt(0) > 0x2e7f ? 1 : 0.5), 0);
    const floorCompact = computed(() => cards.value.length >= 3 || cards.value.some((card) => labelUnits(card.label) > 6));
    // Only three tabs on still cap every tab at half the row.
    const barCrowded = computed(() => cards.value.length >= 3);
    const unread = dock.statusDockUnreadFloor;
    const unreadLabel = computed(() => (unread && unread.value !== null ? String(unread.value + 1).padStart(2, "0") : ""));
    const emptyLabel = computed(() => (floor && floor.value !== null ? "这一层没有状态栏" : "这张卡还没有状态栏"));

    // The card's document is mounted as a real element, not markup: Vue would
    // only ever see an empty host here. Each floor and card gets its own host,
    // which mounts once; later renders of the same host leave it alone.
    const mountFrame = (el) => {
      const card = active && active.value;
      if (!el || !card || card.kind !== "html") return;
      if (el._statusDockSource === card.html && el.firstElementChild) return;
      el.textContent = "";
      el._statusDockSource = card.html;
      const frame = dock.buildStatusDockCardFrame ? dock.buildStatusDockCardFrame(card) : null;
      if (frame) el.appendChild(frame);
    };

    // The composable sizes this element from the outside (its height and the
    // gap under it), so it has to be told which element it is and when it is gone.
    // The element can also be swapped under the component: after a render error
    // Vue mounts a new root for the same instance, and onMounted does not run
    // again for it.
    const root = ref(null);
    onMounted(() => { if (dock.registerStatusDockSheet) dock.registerStatusDockSheet(root.value); });
    onBeforeUnmount(() => { if (dock.registerStatusDockSheet) dock.registerStatusDockSheet(null); });
    watch(root, (el) => { if (el && dock.registerStatusDockSheet) dock.registerStatusDockSheet(el); });

    return {
      root,
      view, cards, active, pending, floor, floorLabel, floorNumber, floorCompact, barCrowded, unreadLabel, emptyLabel,
      mountFrame,
      statusDockMounted: dock.statusDockMounted,
      statusDockSheet: dock.statusDockSheet,
      statusDockSheetFolds: dock.statusDockSheetFolds,
      statusDockStepLabel: dock.statusDockStepLabel,
      statusDockBarOnly: dock.statusDockBarOnly,
      statusDockPinned: dock.statusDockPinned,
      statusDockUnreadFloor: dock.statusDockUnreadFloor,
      statusDockFlashUpdated: dock.statusDockFlashUpdated,
      statusDockPointerDown: dock.statusDockPointerDown,
      statusDockPointerMove: dock.statusDockPointerMove,
      statusDockPointerUp: dock.statusDockPointerUp,
      jumpStatusDockToFloor: dock.jumpStatusDockToFloor,
      jumpStatusDockToUnread: dock.jumpStatusDockToUnread,
      toggleStatusDockPin: dock.toggleStatusDockPin,
      selectStatusDockCard: dock.selectStatusDockCard,
      stepStatusDockSheet: dock.stepStatusDockSheet,
      closeStatusDockSheet: dock.closeStatusDockSheet,
    };
  }
};
</script>
