<template>
  <!-- Full-bleed embedded page: the only exit on narrow screens is this floating
       Back ball (the workshop is a detail view; there is no title bar). It
       starts at the right edge, vertically centred, and can be dragged anywhere
       inside the page. A tap (or keyboard activation) goes back; a drag only
       moves it. -->
  <!-- Deliberately solid, not .rph-glass: the ball floats over an iframe, and a
       backdrop-filter there forces cross-document composition every frame
       (design doc §3.3 note / §14.3). -->
  <button type="button" ref="ball" aria-label="返回"
    class="embedded-back-ball"
    :class="{ 'is-positioned': dragPosition, 'is-dragging': dragging }"
    :style="dragPosition ? { left: dragPosition.left + 'px', top: dragPosition.top + 'px' } : null"
    @pointerdown="onPointerDown" @pointermove="onPointerMove"
    @pointerup="onPointerUp" @pointercancel="onPointerCancel"
    @click="onClick">
    <svg fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
      <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M10 19l-7-7m0 0l7-7m-7 7h18"></path>
    </svg>
  </button>
  <div class="flex-1 w-full relative bg-white h-full">
    <div v-if="loading" class="absolute inset-0 z-10 flex items-center justify-center bg-gray-50">
      <div class="flex flex-col items-center">
        <svg class="embedded-loading-spinner" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <circle class="embedded-loading-spinner__track" cx="12" cy="12" r="9"></circle>
          <circle class="embedded-loading-spinner__arc" cx="12" cy="12" r="9"></circle>
        </svg>
        <div class="text-gray-500 font-medium">{{ loadingText }}</div>
      </div>
    </div>
    <!-- Remote-page error state (batch C1, 2026-12-05): without it the loading
         spinner spun forever on a dead network. Only mounted for remote pages
         (the万相广场 plaza) via the `remote` prop; local workshop pages are
         packaged with the app and can never need this. A cross-origin load
         "failure" is indistinguishable from success (no readable content, no
         onerror), so a fired load clears the watchdog and the WebView's own
         error page stays the fast-fail exit — the system-browser button in the
         hosting panel (z-30, above this overlay) remains the escape hatch. -->
    <div v-if="remoteError" class="absolute inset-0 z-20 flex items-center justify-center bg-gray-50">
      <div class="flex flex-col items-center text-center px-6">
        <svg class="w-10 h-10 text-gray-400" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
          <path stroke-linecap="round" stroke-linejoin="round" stroke-width="1.5"
            d="M12 8v4m0 4h.01M3.07 19H21L13 4a1 1 0 00-1.86 0L3.07 19z"></path>
        </svg>
        <p class="mt-3 text-sm font-bold text-gray-700">网络连接不可用</p>
        <p class="mt-1 text-xs text-gray-500">无法加载页面内容，请检查网络后重试。</p>
        <button type="button" @click="remoteRetry"
          class="mt-4 px-4 py-2 bg-primary-600 hover:bg-primary-700 text-white rounded-lg text-sm font-bold active:scale-95 transition-all">
          重试
        </button>
      </div>
    </div>
    <iframe ref="frame" :src="iframeSrc" @load="onIframeLoad" class="absolute inset-0 w-full h-full border-0"
      allow="clipboard-write"
      sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-modals allow-downloads"></iframe>
  </div>
</template>

<script>
// A pointer travel below this is still a tap: fingers wobble a few pixels.
const DRAG_THRESHOLD = 6;
// Keep the ball fully inside the page, clear of the physical edges.
const EDGE_GAP = 8;
// Batch C1: a remote page that neither fires load nor goes offline within
// this window is a connection black hole (the plaza domain under weak
// network) — give up waiting and show the error state. Measured on headless
// Edge: a hanging sub-frame load does NOT fire within 12s+, so the watchdog
// only ever wins against genuinely dead connections.
const REMOTE_LOAD_TIMEOUT_MS = 20000;
// Loads of unattributable cross-origin documents arriving within this window
// of arming are treated as stale (previous document finishing, not the new
// navigation) — see onIframeLoad.
const REMOTE_LOAD_GRACE_MS = 2000;

export default {
  props: {
    src: String,
    loading: Boolean,
    loadingText: String,
    // Batch C1: only remote (non-packaged) pages get the weak-network error
    // state. SquarePanel passes true; the workshop pages ship inside the APK
    // and never need it.
    remote: Boolean
  },
  emits: ['load', 'back'],
  data() {
    return {
      dragging: false,
      // null = default CSS position (right edge, vertically centred).
      dragPosition: null,
      drag: null,
      suppressClick: false,
      // Batch C1 weak-network state.
      remoteError: false,
      retryCounter: 0,
      loadWatchdog: null,
      watchdogArmedAt: 0
    };
  },
  computed: {
    // Retry reloads the iframe through a cache-buster (same trick as
    // app.mjs's entry-path `?t=` reset) without touching the parent-owned
    // src prop.
    iframeSrc() {
      if (!this.retryCounter) return this.src;
      try {
        const url = new URL(this.src, window.location.href);
        url.searchParams.set('rphRetry', String(this.retryCounter));
        return url.href;
      } catch (_) {
        return this.src + (this.src.includes('?') ? '&' : '?') + 'rphRetry=' + this.retryCounter;
      }
    }
  },
  watch: {
    // Every entry into the view re-arms the parent's src with a fresh ?t=;
    // treat that as a new load attempt.
    src() {
      if (!this.remote) return;
      this.remoteError = false;
      this.startRemoteWatchdog();
    },
    // The parent flips `loading` off on every load it sees. If the page
    // arrives late (slower than the watchdog), stand the error state down —
    // an error overlay over a loaded page is pure noise. Same for the
    // WebView's own fast-fail error page: the hosting panel's system-browser
    // button is that exit, not ours.
    loading(val) {
      if (!val) this.remoteError = false;
    }
  },
  mounted() {
    window.addEventListener('resize', this.clampToHost);
    window.addEventListener('offline', this.onWindowOffline);
    if (this.remote) this.startRemoteWatchdog();
  },
  beforeUnmount() {
    window.removeEventListener('resize', this.clampToHost);
    window.removeEventListener('offline', this.onWindowOffline);
    this.clearRemoteWatchdog();
    this.drag = null;
  },
  methods: {
    // --- Batch C1 weak-network watchdog (remote pages only) ---
    startRemoteWatchdog() {
      if (!this.remote) return;
      this.clearRemoteWatchdog();
      this.watchdogArmedAt = Date.now();
      if (navigator.onLine === false) {
        // Primary signal: Android WebView's onLine rides ConnectivityManager
        // and is reliable — a dead network fails before we even wait.
        this.remoteError = true;
        return;
      }
      this.loadWatchdog = setTimeout(() => {
        this.loadWatchdog = null;
        // The parent clears `loading` on every (re-emitted) load event — a
        // stale document's load included. If the parent saw a load we never
        // claim failure: an error overlay on a visibly loaded page is worse
        // than a silent spinner.
        if (this.loading) this.remoteError = true;
      }, REMOTE_LOAD_TIMEOUT_MS);
    },
    clearRemoteWatchdog() {
      if (this.loadWatchdog) {
        clearTimeout(this.loadWatchdog);
        this.loadWatchdog = null;
      }
    },
    onWindowOffline() {
      // Only remote pages can meaningfully fail on a network drop.
      if (this.remote) this.remoteError = true;
    },
    onIframeLoad() {
      // A fired load usually clears the watchdog — even for cross-origin
      // error pages we cannot read; the WebView's own error page is the
      // fast-fail exit (deliberately not intercepted). BUT two load events
      // must NOT clear it, or the watchdog dies before the hang it exists
      // for (headless-Edge verified): (1) the spurious about:blank load that
      // fires when the iframe re-navigates, (2) a STALE load from the
      // previous document completing right after src switched (the
      // leave-and-reenter-under-weak-network case). Cross-origin documents
      // cannot be attributed, so they only count after a 2s grace window.
      let readableHref = null;
      try {
        readableHref = this.$refs.frame?.contentWindow?.location?.href ?? null;
      } catch (_) {
        readableHref = undefined; // cross-origin: a real navigation happened
      }
      if (readableHref === 'about:blank' || readableHref === '') return;
      if (readableHref === undefined && Date.now() - this.watchdogArmedAt < REMOTE_LOAD_GRACE_MS) return;
      this.clearRemoteWatchdog();
      this.$emit('load');
    },
    remoteRetry() {
      this.remoteError = false;
      this.retryCounter += 1;
      this.startRemoteWatchdog();
    },
    hostElement() {
      return this.$refs.ball?.offsetParent || null;
    },
    clampToHost() {
      if (!this.dragPosition) return;
      const ball = this.$refs.ball;
      const host = this.hostElement();
      if (!ball || !host) return;
      this.dragPosition = {
        left: Math.min(this.dragPosition.left, Math.max(EDGE_GAP, host.clientWidth - ball.offsetWidth - EDGE_GAP)),
        top: Math.min(this.dragPosition.top, Math.max(EDGE_GAP, host.clientHeight - ball.offsetHeight - EDGE_GAP))
      };
    },
    onPointerDown(event) {
      if (event.pointerType === 'mouse' && event.button !== 0) return;
      const ball = this.$refs.ball;
      const host = this.hostElement();
      if (!ball || !host) return;
      const ballRect = ball.getBoundingClientRect();
      const hostRect = host.getBoundingClientRect();
      this.drag = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        left: ballRect.left - hostRect.left,
        top: ballRect.top - hostRect.top,
        moved: false
      };
      this.dragging = true;
      try {
        ball.setPointerCapture(event.pointerId);
      } catch {}
    },
    onPointerMove(event) {
      const drag = this.drag;
      if (!drag || drag.pointerId !== event.pointerId) return;
      const dx = event.clientX - drag.startX;
      const dy = event.clientY - drag.startY;
      if (!drag.moved && Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
      drag.moved = true;
      const ball = this.$refs.ball;
      const host = this.hostElement();
      if (!ball || !host) return;
      const maxLeft = Math.max(EDGE_GAP, host.clientWidth - ball.offsetWidth - EDGE_GAP);
      const maxTop = Math.max(EDGE_GAP, host.clientHeight - ball.offsetHeight - EDGE_GAP);
      this.dragPosition = {
        left: Math.min(Math.max(EDGE_GAP, drag.left + dx), maxLeft),
        top: Math.min(Math.max(EDGE_GAP, drag.top + dy), maxTop)
      };
    },
    onPointerUp(event) {
      const drag = this.drag;
      if (!drag || drag.pointerId !== event.pointerId) return;
      this.drag = null;
      this.dragging = false;
      try {
        this.$refs.ball?.releasePointerCapture(event.pointerId);
      } catch {}
      // A drag that happens to end on the ball still fires click; swallow it.
      if (drag.moved) {
        this.suppressClick = true;
        setTimeout(() => { this.suppressClick = false; }, 0);
      }
    },
    onPointerCancel(event) {
      const drag = this.drag;
      if (!drag || drag.pointerId !== event.pointerId) return;
      this.drag = null;
      this.dragging = false;
    },
    onClick() {
      if (this.suppressClick) return;
      this.$emit('back');
    }
  }
};
</script>
