<template>
    <!-- Conversation list. The home screen (default entry point, replaces the
         old "chat is the app root" model); the chat is a detail view on top. -->
    <div class="conversation-list flex flex-col h-full min-h-0 bg-gray-50"
        :class="privacyOn ? 'is-private' : ''">
        <div ref="listScrollEl" class="conversation-list__scroll min-h-0 flex-1 overflow-y-auto custom-scrollbar"
            @scroll.passive="onListScroll"
            @touchstart="onListTouchStart"
            @touchmove="onListTouchMove"
            @touchend="onListTouchEnd"
            @touchcancel="onListTouchEnd">
        <!-- The title bar and the search field form one band that scrolls with
             the list and sticks to its top, so rows pass underneath and the
             acrylic actually has something to blur (2026-11-26). Before that the
             header sat outside the scroll container and never had content behind
             it. .rph-glass is the opt-in marker the mobile backdrop-filter
             whitelist keys on; the recipe owns the fill. -->
        <div class="conversation-list__head rph-glass rph-acrylic">
            <!-- bg-white/90, not /85: the dark-theme override in styles.css covers
                 the 10-step opacity scale (40/50/60/70/80/90/95) only, so a stray
                 /85 stayed white in dark mode and lit up this whole bar. -->
            <header class="flex items-center gap-2 border-b border-gray-200 bg-white/90 px-4 h-14">
            <!-- Same title spec as the other tab roots (2026-11-24): 20px/24px on
                 phones, 24px/28 on wide screens, 24px primary glyph. -->
            <h2 class="flex items-center font-bold text-gray-800 truncate text-xl md:text-2xl">
                <svg class="w-6 h-6 md:w-7 md:h-7 mr-2 flex-shrink-0 text-primary-600"
                    fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
                        d="M8 10h.01M12 10h.01M16 10h.01M9 16H5a2 2 0 01-2-2V6a2 2 0 012-2h14a2 2 0 012 2v8a2 2 0 01-2 2h-5l-5 5v-5z"></path>
                </svg>
                会话
            </h2>
            <div class="ml-auto flex items-center gap-1">
                <!-- The three actions use the shared secondary icon-button block
                     (2026-11-24), so header buttons read the same on every page. -->
                <button type="button" @click="currentView = 'characters'" class="settings-icon-button"
                    title="管理角色卡" aria-label="角色卡管理">
                    <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
                            d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z"></path>
                    </svg>
                </button>
                <!-- Direct blank-card creation (2026-11-24) between management and
                     import: the management view's add menu still offers the same
                     action, but creating a card is common enough to be one tap
                     from the list. -->
                <button type="button" @click="createNewCharacter" class="settings-icon-button"
                    title="新建角色卡" aria-label="新建角色卡">
                    <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
                            d="M12 4v16m8-8H4"></path>
                    </svg>
                </button>
                <button type="button" @click="importInputRef?.click()" class="settings-icon-button"
                    title="导入角色卡" aria-label="导入角色卡">
                    <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
                            d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4"></path>
                    </svg>
                </button>
                <!-- Privacy mode (2026-11-25): blurs every row; a long press
                     peeks at one. The glyph shows the state, not the action:
                     open eye = rows visible, slashed eye = rows hidden. -->
                <button type="button" @click="togglePrivacyMode"
                    class="settings-icon-button privacy-toggle"
                    :class="{ 'is-active': privacyOn }"
                    :aria-pressed="privacyOn ? 'true' : 'false'"
                    :title="privacyOn ? '关闭隐私模式' : '隐私模式'"
                    :aria-label="privacyOn ? '关闭隐私模式' : '隐私模式'">
                    <svg v-if="!privacyOn" class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
                            d="M2.036 12.322a1.012 1.012 0 010-.639C3.423 7.51 7.36 4.5 12 4.5c4.638 0 8.573 3.007 9.963 7.178.07.207.07.431 0 .639C20.577 16.49 16.64 19.5 12 19.5c-4.638 0-8.573-3.007-9.963-7.178z"></path>
                        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
                            d="M15 12a3 3 0 11-6 0 3 3 0 016 0z"></path>
                    </svg>
                    <svg v-else class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
                            d="M3.98 8.223A10.477 10.477 0 001.934 12C3.226 16.338 7.244 19.5 12 19.5c.993 0 1.953-.138 2.863-.395M6.228 6.228A10.45 10.45 0 0112 4.5c4.756 0 8.773 3.162 10.065 7.498a10.523 10.523 0 01-4.293 5.774M6.228 6.228L3 3m3.228 3.228l3.65 3.65m7.894 7.894L21 21m-3.228-3.228l-3.65-3.65m0 0a3 3 0 10-4.243-4.243m4.242 4.242L9.88 9.88"></path>
                    </svg>
                </button>
                <input ref="importInputRef" type="file" accept=".png,.json" @change="importCharacter($event)"
                    class="hidden" aria-hidden="true">
            </div>
        </header>

        <div class="flex-shrink-0 px-4 pt-3 pb-2">
            <div class="relative">
                <input v-model="query" type="text" inputmode="search" placeholder="搜索角色卡..."
                    class="w-full rounded-xl border border-gray-200 bg-white py-2 pl-9 pr-3 text-sm text-gray-700 placeholder:text-gray-400 focus:border-primary-400 focus:outline-none focus:ring-2 focus:ring-primary-500/20" />
                <svg class="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" fill="none"
                    stroke="currentColor" viewBox="0 0 24 24">
                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
                        d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"></path>
                </svg>
            </div>
        </div>
        </div>

        <!-- Filter FLIP (continuity spec patterns d/h): typing the search query
             glides the surviving rows to their new slots and fades the filtered
             ones out in place; clearing the query fades rows back in. The
             first-mount stagger binding rides the same wrapper untouched. -->
        <transition-group tag="div" name="conv-filter"
            :class="['conversation-list__rows pb-2', { 'stagger-batch': staggerOpen }]"
            @animationend="endStaggerOnLast($event)" @animationstart.capture="endStaggerOnStart"
            @before-leave="onRowBeforeLeave">
            <div v-for="(item, i) in visibleConversations" :key="rowKey(item)"
                class="conversation-row-slot relative overflow-hidden"
                :data-char-uuid="item.char?.uuid || ''"
                :style="{ '--stagger-i': i }">
                <!-- QQ-style row actions (2026-12-10): the actions RIDE the row's
                     edges — 开副本 hangs off the row's left edge, 编辑/删除 off
                     its right edge — so they slide in with the gesture, tracking
                     the finger 1:1, instead of waiting under a lifted lid. The
                     slot's overflow-hidden clips them while closed, and since
                     they never sit behind the row, no row tint can bleed them
                     through a row that never moved. -->
                <div class="conversation-row-slide"
                    :class="isRowSwiping(item) ? 'is-swiping' : ''"
                    :style="{ transform: 'translateX(' + rowOffset(item) + 'px)' }">
                <div class="conversation-row-under conversation-row-under--start">
                    <button type="button" @click.stop="rowDuplicate(item)"
                        class="row-action row-action--copy" title="开副本（全新会话与记忆）">
                        <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
                                d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z"></path>
                        </svg>
                        <span>开副本</span>
                    </button>
                </div>
                <div class="conversation-row-under conversation-row-under--end">
                    <button type="button" @click.stop="rowEdit(item)" class="row-action row-action--edit" title="编辑角色卡">
                        <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
                                d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z"></path>
                        </svg>
                        <span>编辑</span>
                    </button>
                    <button type="button" @click.stop="rowDelete(item)" class="row-action row-action--delete" title="删除角色卡">
                        <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
                                d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"></path>
                        </svg>
                        <span>删除</span>
                    </button>
                </div>
                <!-- 行与外层槽一律矩形（2026-12-10 用户裁决：条目改矩形更整齐）：
                     滑开时行缘与按钮方对方无缝拼接，无缺角无圆弧；overflow-hidden
                     继续负责裁掉关闭态的滑入按钮 -->
                <button type="button"
                @click="openConversation($event, item)"
                @pointerdown="onRowPointerDown(item, $event)"
                @pointerup="onRowPointerUp(item, $event)"
                @pointerleave="onRowPointerLeave(item, $event)"
                @pointercancel="onRowPointerCancel(item, $event)"
                @pointermove="onRowPointerMove(item, $event)"
                @contextmenu="onRowContextMenu"
                @touchmove="onRowTouchMove"
                :class="['conversation-row w-full flex items-center text-left transition-colors bg-gray-50',
                    'gap-3 px-2.5 py-2.5',
                    item.index === currentCharacterIndex ? 'is-active' : '',
                    isRedacted(item) ? 'is-redacted' : '',
                    flashKey === rowKey(item) ? 'conversation-row--flash' : '']">
                <span class="conversation-row__avatar relative flex-shrink-0 rounded-full overflow-hidden border border-gray-200 bg-gray-100 w-11 h-11">
                    <img v-if="item.char.avatar && !avatarFailed(item) && !isDefaultAvatar(item.char.avatar)" :src="item.char.avatar" alt=""
                        class="conversation-row__avatar-media h-full w-full object-cover" @error="markAvatarFailed(item)" />
                    <span v-else
                        class="conversation-row__avatar-media flex h-full w-full items-center justify-center bg-gradient-to-br from-primary-500 to-primary-600 font-bold text-white text-sm">
                        {{ (item.char.name || '?').charAt(0).toUpperCase() }}
                    </span>
                    <span v-if="isUnread(item) && !isGeneratingHere(item)"
                        class="conversation-row__unread absolute right-0 top-0 h-2.5 w-2.5 rounded-full bg-red-500 ring-2 ring-white"
                        aria-label="有新回复"></span>
                </span>

                <span class="min-w-0 flex-1">
                    <span class="flex items-baseline gap-2">
                        <span class="conversation-row__name truncate font-bold text-gray-800 text-sm">
                            {{ item.char.name || '未命名角色' }}
                        </span>
                        <span class="conversation-row__time ml-auto flex-shrink-0 text-[10px] text-gray-500 tabular-nums">
                            {{ formatConversationTime(item.summary && item.summary.at) }}
                        </span>
                    </span>
                    <span class="mt-0.5 flex items-center gap-1.5 text-gray-600 text-xs">
                        <span v-if="isGeneratingHere(item)"
                            class="conversation-row__status flex-shrink-0 rounded bg-primary-100 px-1 text-[9px] font-bold text-primary-700">生成中</span>
                        <span class="conversation-row__preview truncate">{{ previewFor(item) }}</span>
                    </span>
                </span>
                </button>
                </div>
            </div>

            <div v-if="!visibleConversations.length" key="empty" class="flex flex-col items-center justify-center gap-3 px-6 py-16 text-center">
                <div class="flex h-14 w-14 items-center justify-center rounded-full bg-gray-100 text-gray-400">
                    <svg class="h-7 w-7" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="1.6"
                            d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0z"></path>
                    </svg>
                </div>
                <p class="text-sm font-medium text-gray-600">{{ query ? '没有匹配的角色卡' : '还没有角色卡' }}</p>
                <button v-if="!query" type="button" @click="currentView = 'characters'"
                    class="rounded-xl bg-primary-600 px-4 py-2 text-sm font-bold text-white shadow-sm transition-colors hover:bg-primary-700">
                    去角色卡管理
                </button>
            </div>
        </transition-group>
        </div>
    </div>
</template>

<script>
import { computed, inject, onBeforeUnmount, onMounted, reactive, ref } from "vue";
import { armFlightFromElement } from "../../modules/motion-flight.mjs";
import { endStaggerWindow, staggerWindowOpen } from "../../modules/stagger-entrance.mjs";
import { isDefaultAvatar } from "../../modules/utils.mjs";

// Relative labels are enough for a conversation list: exact timestamps are one
// tap away inside the chat.
const formatConversationTime = (value) => {
  const at = Number(value) || 0;
  if (!at) return '';
  const date = new Date(at);
  const now = new Date();
  const sameDay = date.toDateString() === now.toDateString();
  const pad = (n) => String(n).padStart(2, '0');
  if (sameDay) return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
  const yesterday = new Date(now.getTime() - 86400000);
  if (date.toDateString() === yesterday.toDateString()) return '昨天';
  if (date.getFullYear() === now.getFullYear()) return `${date.getMonth() + 1}/${date.getDate()}`;
  return `${date.getFullYear()}/${date.getMonth() + 1}/${date.getDate()}`;
};

export default {
  setup() {
    const ctx = inject("appContext");
    const query = ref('');
    // Hidden card-import input opened by the header button; importCharacter
    // accepts .png/.json and resets the input itself after each run.
    const importInputRef = ref(null);

    // Thumbnails must never render blank: PNG imports carry the card image as
    // a data URL. The built-in placeholder avatar and a failed decode (corrupt
    // backup, bad data URL) both fall back to the letter circle below — the
    // placeholder never renders as the gray image (2026-12-22, the
    // maintainer's call).
    const avatarFailures = ref(new Set());
    const avatarKey = (item) => item.char?.uuid || `${item.index}:${item.char?.name || ''}`;
    const markAvatarFailed = (item) => {
        const key = avatarKey(item);
        if (!avatarFailures.value.has(key)) {
            const next = new Set(avatarFailures.value);
            next.add(key);
            avatarFailures.value = next;
        }
    };
    const avatarFailed = (item) => avatarFailures.value.has(avatarKey(item));

    // --- Privacy mode (2026-11-25) ---
    // settings.privacyMode persists with the rest of the app settings. While it
    // is on every row is blurred; holding a row peeks at it. Releasing keeps the
    // row readable briefly (0.35s) and then blurs it again, so the content does
    // not vanish in the same frame as the finger. A held peek never opens the
    // chat: the click that follows a reveal is swallowed once, while a normal
    // tap keeps opening the conversation with or without privacy mode.
    const LONG_PRESS_MS = 260;
    const PEEK_MOVE_TOLERANCE = 8;
    const PEEK_REBLUR_MS = 350;
    const revealedKey = ref(null);
    let peekTimer = 0;
    let reblurTimer = 0;
    let peekKey = null;
    let peekStart = null;
    let suppressClickKey = null;

    const privacyOn = computed(() => !!ctx?.settings?.privacyMode);
    const rowKey = (item) => item.char?.uuid || String(item.index);
    // Immediate tap feedback (2026-12-03): the row pulses once while the
    // character and history load behind the scenes.
    const flashKey = ref(null);
    let flashTimer = 0;
    const isRedacted = (item) => privacyOn.value && revealedKey.value !== rowKey(item);

    const cancelPeekTimers = () => {
      clearTimeout(peekTimer);
      peekTimer = 0;
      clearTimeout(reblurTimer);
      reblurTimer = 0;
    };

    const togglePrivacyMode = () => {
      if (!ctx?.settings) return;
      ctx.settings.privacyMode = !ctx.settings.privacyMode;
      // Whatever was peeked at must not stay readable after the switch.
      revealedKey.value = null;
      cancelPeekTimers();
      peekKey = null;
      peekStart = null;
    };

    const startPeek = (item, event) => {
      if (!privacyOn.value) return;
      if (event?.isPrimary === false) return;
      cancelPeekTimers();
      // A new press starts a new gesture: suppression only ever applies to the
      // click that ends the gesture which revealed the row.
      suppressClickKey = null;
      peekKey = rowKey(item);
      peekStart = { x: event.clientX, y: event.clientY };
      peekTimer = setTimeout(() => {
        peekTimer = 0;
        revealedKey.value = peekKey;
        // Kept until the click that follows the release. It deliberately has no
        // expiry timer: holding for longer than a second used to drop the guard
        // and the release then opened the chat.
        suppressClickKey = peekKey;
      }, LONG_PRESS_MS);
    };

    // Release: stay readable for a moment, then blur again. The pointerleave
    // that follows a touch release must not cut this short, so endPeek() only
    // acts while the press is still active.
    const releasePeek = () => {
      if (!peekKey) return;
      const key = peekKey;
      clearTimeout(peekTimer);
      peekTimer = 0;
      peekKey = null;
      peekStart = null;
      if (revealedKey.value !== key) return;
      clearTimeout(reblurTimer);
      reblurTimer = setTimeout(() => {
        reblurTimer = 0;
        if (revealedKey.value === key) revealedKey.value = null;
      }, PEEK_REBLUR_MS);
    };

    const endPeek = () => {
      // Moving away or cancelling while still holding hides the row at once.
      if (!peekKey) return;
      cancelPeekTimers();
      if (revealedKey.value === peekKey) revealedKey.value = null;
      peekKey = null;
      peekStart = null;
    };

    const movePeek = (event) => {
      if (!peekStart) return;
      if (Math.abs(event.clientX - peekStart.x) > PEEK_MOVE_TOLERANCE
          || Math.abs(event.clientY - peekStart.y) > PEEK_MOVE_TOLERANCE) endPeek();
    };

    const onRowContextMenu = (event) => {
      // While hidden, a long press belongs to the peek gesture: suppress the
      // WebView context menu so it cannot be used to inspect the avatar.
      if (privacyOn.value) event.preventDefault();
    };

    // --- QQ-style row swipe actions (2026-12-10) ---
    // Right swipe (finger →) reveals 开副本 on the left edge; left swipe
    // reveals 编辑/删除 on the right. One row is revealed at a time; the
    // gesture coexists with the privacy long-press peek (peek needs a
    // stationary hold, swipe needs movement — the intent lock below decides
    // which one a gesture belongs to within the first ~10px).
    const SWIPE_SLOP = 10;          // px before the horizontal intent locks in
    const SWIPE_ROW_ACTION = 64;    // one action button
    const SWIPE_OPEN_END = -(SWIPE_ROW_ACTION * 2);   // 编辑/删除 behind the right edge
    const SWIPE_OPEN_START = SWIPE_ROW_ACTION;        // 开副本 behind the left edge
    const SWIPE_OPEN_RATIO = 0.45;  // release threshold to stay revealed
    const swipeDrag = reactive({
      key: null, active: false, intent: null, moved: false,
      startX: 0, startY: 0, base: 0, offset: 0, pointerId: null
    });
    const openRowKey = ref(null);
    const openRowSide = ref(null); // 'start' = 开副本 | 'end' = 编辑/删除
    // The click that ends a swipe gesture must not open the chat.
    const swipeClickGuardKey = ref(null);

    const closeSwipeRow = () => { openRowKey.value = null; openRowSide.value = null; };

    // Rubber-band overscroll at the list ends (2026-12-29 弹簧上下滑): pull
    // past the top or bottom edge and the content follows the finger with
    // heavy damping, then settles back on the spring token. The row swipe
    // owns horizontal gestures, so it wins when active; reduced motion
    // opts out entirely.
    const listScrollEl = ref(null);
    const listRubber = { engaged: false, startY: 0 };
    const listReducedMotion = typeof window !== 'undefined' && window.matchMedia
        ? window.matchMedia('(prefers-reduced-motion: reduce)').matches : false;
    const listRubberClear = () => {
        const el = listScrollEl.value;
        if (!el) return;
        el.classList.remove('is-rubber', 'is-rubber-release');
        el.style.removeProperty('--rph-overscroll');
    };
    const onListTouchStart = (event) => {
        listRubber.engaged = false;
        listRubber.startY = event.touches[0].clientY;
        cancelFlingRubber();
        scrollSamples.length = 0;
    };

    // A fling that reaches an edge must NOT stop dead — the fling's residual
    // velocity carries into a damped overshoot that hands off to the same
    // spring settle the touch rubber uses (2026-12-30, 惯性与弹簧不割裂).
    const scrollSamples = [];
    let flingRubberRaf = 0;
    const cancelFlingRubber = () => {
        if (flingRubberRaf) { cancelAnimationFrame(flingRubberRaf); flingRubberRaf = 0; }
        const el = listScrollEl.value;
        if (el) { el.classList.remove('is-rubber'); el.style.removeProperty('--rph-overscroll'); }
    };
    const runFlingRubber = (entryVelocity, sign) => {
        const el = listScrollEl.value;
        if (!el) return;
        cancelAnimationFrame(flingRubberRaf);
        el.classList.add('is-rubber');
        // Damped-spring integrator: x starts at 0 moving with the fling's
        // arrival velocity (boosted x2.5 — the browser bleeds speed off the
        // fling before the clamp, so a plain continuation reads as dead).
        // Underdamped (zeta ~0.45): rises, overshoots, settles — one
        // continuous motion with no restart point.
        let x = 0;
        let v = sign * Math.max(1.5, Math.abs(entryVelocity) * 2.5);
        const W2 = 0.0004;
        const DAMP = 0.018;
        let last = performance.now();
        const frame = (now) => {
            const dt = Math.min(24, now - last);
            last = now;
            v += (-W2 * x - DAMP * v) * dt;
            x += v * dt;
            if (Math.abs(x) > 0.4 || Math.abs(v) > 0.02) { flingRubberRaf = requestAnimationFrame(frame); return; }
            flingRubberRaf = 0;
            // hand the settle to the shared CSS spring
            el.classList.remove('is-rubber');
            el.classList.add('is-rubber-release');
            el.style.setProperty('--rph-overscroll', '0px');
            const cleanup = () => {
                el.removeEventListener('transitionend', cleanup);
                el.classList.remove('is-rubber-release');
                el.style.removeProperty('--rph-overscroll');
            };
            el.addEventListener('transitionend', cleanup);
            setTimeout(cleanup, 600);
        };
        flingRubberRaf = requestAnimationFrame(frame);
    };
    const trackFling = () => {
        const el = listScrollEl.value;
        if (!el || listReducedMotion) return;
        const now = performance.now();
        const y = el.scrollTop;
        const prev = scrollSamples.length ? scrollSamples[scrollSamples.length - 1] : null;
        scrollSamples.push({ t: now, y });
        while (scrollSamples.length > 2 && now - scrollSamples[0].t > 120) scrollSamples.shift();
        if (!prev || scrollSamples.length < 2) return;
        if (flingRubberRaf) return;
        const max = el.scrollHeight - el.clientHeight;
        const crossedTop = prev.y > 0 && y <= 0;
        const crossedBottom = prev.y < max && y >= max;
        if (!crossedTop && !crossedBottom) return;
        const first = scrollSamples[0];
        const dt = now - first.t;
        if (dt < 16) return;
        const v = (y - first.y) / dt;
        if (Math.abs(v) < 0.25) return; // gentle arrival: no bounce
        runFlingRubber(v, crossedTop ? 1 : -1);
        scrollSamples.length = 0;
    };
    const onListTouchMove = (event) => {
        const el = listScrollEl.value;
        if (!el || listReducedMotion || swipeDrag.active) return;
        const max = el.scrollHeight - el.clientHeight;
        const atTop = el.scrollTop <= 0;
        const atBottom = el.scrollTop >= max;
        const dy = event.touches[0].clientY - listRubber.startY;
        const pulling = (atTop && dy > 0) || (atBottom && dy < 0);
        if (!listRubber.engaged && !pulling) return;
        if (!listRubber.engaged) {
            // anchor at the moment the edge pull starts, so prior scrolling
            // does not inject a jump into the offset
            listRubber.startY = event.touches[0].clientY;
            listRubber.engaged = true;
            el.classList.add('is-rubber');
            el.classList.remove('is-rubber-release');
        }
        let offset = (event.touches[0].clientY - listRubber.startY) * 0.22;
        offset = Math.max(-72, Math.min(72, offset));
        if (!atTop) offset = -Math.abs(offset);
        el.style.setProperty('--rph-overscroll', offset.toFixed(1) + 'px');
        // No preventDefault here: the native scroll already stops at the
        // container edge, and cancelling the event would eat the fling
        // momentum (2026-12-30 惯性回归).
    };
    const onListTouchEnd = () => {
        const el = listScrollEl.value;
        if (!el || !listRubber.engaged) return;
        listRubber.engaged = false;
        el.classList.remove('is-rubber');
        el.classList.add('is-rubber-release');
        el.style.setProperty('--rph-overscroll', '0px');
        const cleanup = () => {
            el.removeEventListener('transitionend', cleanup);
            listRubberClear();
        };
        el.addEventListener('transitionend', cleanup);
        setTimeout(cleanup, 500);
    };
    const onListScroll = () => {
        if (openRowKey.value) closeSwipeRow();
        trackFling();
    };

    const rowOffset = (item) => {
      const key = rowKey(item);
      if (swipeDrag.active && swipeDrag.key === key) return swipeDrag.offset;
      if (openRowKey.value === key) return openRowSide.value === 'start' ? SWIPE_OPEN_START : SWIPE_OPEN_END;
      return 0;
    };
    const isRowSwiping = (item) => swipeDrag.active && swipeDrag.key === rowKey(item);

    const onRowPointerDown = (item, event) => {
      startPeek(item, event);
      swipeDrag.key = rowKey(item);
      swipeDrag.intent = null;
      swipeDrag.moved = false;
      swipeDrag.active = false;
      swipeDrag.startX = event.clientX;
      swipeDrag.startY = event.clientY;
      swipeDrag.base = rowOffset(item);
      swipeDrag.offset = swipeDrag.base;
      swipeDrag.pointerId = event.pointerId;
    };

    const onRowPointerMove = (item, event) => {
      movePeek(event);
      if (swipeDrag.key !== rowKey(item)) return;
      const dx = event.clientX - swipeDrag.startX;
      const dy = event.clientY - swipeDrag.startY;
      if (!swipeDrag.intent) {
        if (Math.abs(dx) < SWIPE_SLOP && Math.abs(dy) < SWIPE_SLOP) return;
        // Horizontal intent with a diagonal allowance (natural swipes carry a
        // vertical component; demanding dx > dy strictly mis-reads them as
        // scrolls on the first slop window). Otherwise it belongs to the
        // vertical scroll — abandon the swipe.
        swipeDrag.intent = Math.abs(dx) > Math.abs(dy) * 0.9 ? 'h' : 'v';
        if (swipeDrag.intent !== 'h') { swipeDrag.key = null; return; }
        swipeDrag.active = true;
        if (openRowKey.value && openRowKey.value !== rowKey(item)) closeSwipeRow();
        endPeek(); // the swipe owns this gesture now
        try { event.currentTarget.setPointerCapture?.(swipeDrag.pointerId); } catch (_) { /* capture is optional */ }
      }
      if (swipeDrag.intent !== 'h') return;
      swipeDrag.moved = true;
      let next = swipeDrag.base + dx;
      // Rubber-band past the revealed width instead of hard-clipping.
      if (next < SWIPE_OPEN_END) next = SWIPE_OPEN_END + (next - SWIPE_OPEN_END) * 0.2;
      if (next > SWIPE_OPEN_START) next = SWIPE_OPEN_START + (next - SWIPE_OPEN_START) * 0.2;
      swipeDrag.offset = next;
    };

    // Non-passive touchmove: once horizontal intent locks, suppress the list
    // scroll so the native scroller cannot steal the gesture and end it with
    // a pointercancel mid-drag (touch-action pan-y alone still lets a
    // vertical drift start the scroll). Vue binds element listeners
    // non-passive by default, so preventDefault is honored here.
    const onRowTouchMove = (event) => {
      if (swipeDrag.active && swipeDrag.intent === 'h') event.preventDefault();
    };

    const settleSwipe = (item) => {
      const key = rowKey(item);
      if (swipeDrag.moved && swipeDrag.key === key) swipeClickGuardKey.value = key;
      if (swipeDrag.active && swipeDrag.key === key) {
        if (swipeDrag.offset <= SWIPE_OPEN_END * SWIPE_OPEN_RATIO) {
          openRowKey.value = key; openRowSide.value = 'end';
        } else if (swipeDrag.offset >= SWIPE_OPEN_START * SWIPE_OPEN_RATIO) {
          openRowKey.value = key; openRowSide.value = 'start';
        } else if (openRowKey.value === key) {
          closeSwipeRow();
        }
      }
      swipeDrag.key = null; swipeDrag.active = false; swipeDrag.intent = null;
      swipeDrag.offset = 0; swipeDrag.base = 0;
    };

    const onRowPointerUp = (item) => { releasePeek(); settleSwipe(item); };
    const onRowPointerLeave = (item) => { endPeek(); settleSwipe(item); };
    const onRowPointerCancel = (item) => { endPeek(); settleSwipe(item); };

    const rowDuplicate = async (item) => {
      closeSwipeRow();
      if (typeof ctx?.duplicateCharacter === 'function') await ctx.duplicateCharacter(item.index);
    };
    const rowEdit = (item) => {
      closeSwipeRow();
      ctx?.editCharacter?.(item.index);
    };
    const rowDelete = (item) => {
      closeSwipeRow();
      // deleteCharacter owns the confirm dialog + scoped-data cleanup.
      ctx?.deleteCharacter?.(item.index);
    };

    // ctx entries are refs/computeds; unwrap before deciding the shape.
    const unwrap = (value) => (value && typeof value === 'object' && 'value' in value ? value.value : value);

    const conversations = computed(() => {
      const sorted = unwrap(ctx?.sortedConversations);
      return Array.isArray(sorted) ? sorted : [];
    });

    const visibleConversations = computed(() => {
      const needle = query.value.trim().toLowerCase();
      if (!needle) return conversations.value;
      return conversations.value.filter(item => {
        const name = String(item.char?.name || '').toLowerCase();
        const description = String(item.char?.description || '').toLowerCase();
        return name.includes(needle) || description.includes(needle);
      });
    });

    const isGeneratingHere = (item) => !!(ctx?.isGenerating?.value || ctx?.isRemoteGenerating?.value)
      && item.index === ctx?.currentCharacterIndex?.value;

    const isUnread = (item) => !!item.summary
      && Number(item.summary.at) > Number(item.summary.readAt || 0)
      && item.index !== ctx?.currentCharacterIndex?.value;

    const previewFor = (item) => {
      const preview = item.summary && item.summary.preview;
      if (preview) return preview;
      const description = String(item.char?.description || '').trim();
      if (description) return description;
      return '还没有对话';
    };

    // Filter FLIP leave hook (continuity spec patterns d/h): pin the leaving
    // row at its measured slot so the survivors' move transforms run in the
    // same frame instead of after the fade finishes.
    const onRowBeforeLeave = (el) => {
      const { offsetLeft, offsetTop, offsetWidth, offsetHeight } = el;
      el.style.left = `${offsetLeft}px`;
      el.style.top = `${offsetTop}px`;
      el.style.width = `${offsetWidth}px`;
      el.style.height = `${offsetHeight}px`;
      el.style.position = 'absolute';
    };

    const openConversation = (event, item) => {
      // A swipe release fires a click on the row: swallow that one.
      if (swipeClickGuardKey.value === rowKey(item)) {
        swipeClickGuardKey.value = null;
        return;
      }
      // Tapping a revealed row closes it instead of opening the chat; tapping
      // any other row closes the revealed one and proceeds as usual.
      if (openRowKey.value === rowKey(item)) {
        closeSwipeRow();
        return;
      }
      if (openRowKey.value) closeSwipeRow();
      if (suppressClickKey && suppressClickKey === rowKey(item)) {
        suppressClickKey = null;
        return;
      }
      // Continuity spec pattern a: arm the avatar flight from the tapped row
      // before selectCharacter starts the sheet push. A no-op for gradient
      // fallbacks (no img) and reduced motion.
      armFlightFromElement(event?.currentTarget);
      // 2026-12-03 device finding: the tap read as dead for ~0.5s while
      // selectCharacter loaded the character and history. Flash the row
      // immediately; selectCharacter keeps its own flow.
      flashKey.value = rowKey(item);
      clearTimeout(flashTimer);
      flashTimer = setTimeout(() => { flashKey.value = null; }, 700);
      if (typeof ctx?.selectCharacter === 'function') ctx.selectCharacter(item.index);
    };

          // Motion plan P4: stagger runs once per surface ("home-conversations"). The window
      // closes when the last item finishes (animationend) or via the 700ms
      // fallback scheduled when the batch actually starts animating — CSS
      // animations wait for first display on v-show surfaces, so neither event
      // fires while the view is still hidden.
      const staggerOpen = ref(staggerWindowOpen('home-conversations'));
      let staggerTimer = 0;
      const endStagger = () => {
          if (!staggerOpen.value) return;
          clearTimeout(staggerTimer);
          staggerOpen.value = false;
          endStaggerWindow('home-conversations');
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

    return {
      staggerOpen,
      endStaggerOnStart,
      endStaggerOnLast,
      query,
      importInputRef,
      rowOffset,
      isRowSwiping,
      onRowPointerDown,
      onRowPointerMove,
      onRowTouchMove,
      onRowPointerUp,
      onRowPointerLeave,
      onRowPointerCancel,
      onListScroll,
      rowDuplicate,
      rowEdit,
      rowDelete,
      avatarFailed,
      markAvatarFailed,
      isDefaultAvatar,
      visibleConversations,
      isGeneratingHere,
      isUnread,
      previewFor,
      openConversation,
      onRowBeforeLeave,
      formatConversationTime,
      privacyOn,
      togglePrivacyMode,
      isRedacted,
      rowKey,
      startPeek,
      releasePeek,
      endPeek,
      movePeek,
      onRowContextMenu,
      listScrollEl, onListTouchStart, onListTouchMove, onListTouchEnd,
      ...(ctx || {})
    };
  }
};
</script>
