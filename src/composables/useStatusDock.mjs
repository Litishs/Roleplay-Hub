// useStatusDock — orchestration for the status dock.
//
// The status dock is the per-card home for the cards a reply carries. With the
// dock on for the open card the log stops rendering those cards inline and this
// composable drives the sheet at the bottom of the chat area: its three stops,
// the frame-driven move that pushes the log up instead of covering it, following
// the floor the reader is on, pinning, unread pointers, and the choreography
// around a reply (retreat to half while generating, return to full once the
// card lands). The rules are pure and live in modules/status-dock.mjs; the
// sheet's markup lives in components/chat/StatusDockSheet.vue.
//
// Pattern contract (deps-injecting logic factory, see useUiTemplatePipeline.mjs):
// app.mjs passes state refs and collaborators and spreads the returned members
// into its setup context; the sheet and the chat components read them through
// inject("appContext").
// Contract locks: tests/status-dock-contract.test.mjs.

import { computed, nextTick, ref, watch } from 'vue';
import { prefersReducedMotion } from '../modules/motion-preference.mjs';
import {
    STATUS_DOCK_SNAPS,
    STATUS_DOCK_TUNING,
    assembleStatusDockCards,
    computeReadingLine,
    followFloorAt,
    isAtLogEnd,
    normalizeViewPrefs,
    pinnedFloor,
    pinTargetFor,
    resolveCardArrival,
    resolveStatusDockSnap,
    statusDockSettingVisible,
    statusDockSnapHeights,
    stepStatusDockSnap,
} from '../modules/status-dock.mjs';

const VIEW_PREFS_KEY = 'view_prefs';
const OPEN_SNAPS = STATUS_DOCK_SNAPS.filter((snap) => snap !== 'closed');

export function useStatusDock(deps) {
    const {
        // chat / character state
        chatHistory,
        currentCharacter,
        activeStoryBranchId,
        chatContainer,
        isGenerating,
        isRemoteGenerating,
        isReceiving,
        isMessageThinkingOrRunning,
        uiTemplateUpdateStatus,
        activeUiTemplates,
        isMobileKeyboardOpen,
        isExternalInputFocused,
        // rendering collaborators (useTemplateRenderer products and app.mjs closures)
        renderMarkdownDocked,
        messageUsesHtmlFrame,
        messageHasUiTemplateBlocks,
        getMainText,
        createExecutableHtmlIframe,
        // storage
        getScopedStoredValue,
        setScopedStoredValue,
        // the log's render window (optional: without them only rendered floors can be jumped to)
        loadEarlierChatMessages,
        loadLaterChatMessages,
    } = deps;

    const history = () => chatHistory.value || [];

    /* ---------- per-card preference (card-level `view_prefs` key) ---------- */

    const prefsCache = new Map();   // uuid -> prefs, filled ahead of a switch by preloadCardViewPrefs
    const cardViewPrefs = ref(normalizeViewPrefs(null));
    const statusDockEnabled = computed(() => !!(currentCharacter.value && cardViewPrefs.value.statusDock));

    const readViewPrefs = async (uuid) => {
        try {
            return normalizeViewPrefs(await getScopedStoredValue(VIEW_PREFS_KEY, uuid));
        } catch (error) {
            console.error('Failed to read view prefs:', error);
            return normalizeViewPrefs(null);
        }
    };

    // Awaited by the character switch before the view changes, so the preference
    // is already in memory when the uuid watcher below runs and the log never
    // renders a frame with the cards inline.
    const preloadCardViewPrefs = async (char) => {
        const uuid = char?.uuid;
        if (!uuid) return null;
        const prefs = await readViewPrefs(uuid);
        prefsCache.set(uuid, prefs);
        return prefs;
    };

    // A fresh-start copy of a card starts with the source card's view preferences.
    // An import always gets a fresh uuid and therefore the defaults.
    const copyCardViewPrefs = async (sourceUuid, copyUuid) => {
        if (!sourceUuid || !copyUuid || sourceUuid === copyUuid) return;
        const prefs = prefsCache.get(sourceUuid) || await readViewPrefs(sourceUuid);
        if (!prefs.statusDock) return;
        prefsCache.set(copyUuid, prefs);
        try {
            await setScopedStoredValue(VIEW_PREFS_KEY, copyUuid, prefs, { clone: false });
        } catch (error) {
            console.error('Failed to copy view prefs:', error);
        }
    };

    /* ---------- session state (memory only, reset per card and branch) ---------- */

    const sheet = ref('closed');            // closed | peek | half | full
    const lastSnap = ref('peek');           // the open stop the sheet returns to
    const sheetFitsHalf = ref(false);       // the card on show fits under the half stop: half and full are the same sheet
    const mounted = ref(false);             // the sheet is on screen (also while it slides away)
    const pinned = ref(null);               // null = follow the reader | 'latest' | floor index
    const currentFloor = ref(null);         // the floor whose card is on show
    const unreadFloor = ref(null);          // the newest floor whose card has not been seen
    const activeCardId = ref(null);
    const flashUpdated = ref(false);
    const settingVisible = ref(false);

    const statusDockOpen = computed(() => sheet.value !== 'closed');
    const statusDockEntryDot = computed(() => (
        statusDockEnabled.value && !statusDockOpen.value && unreadFloor.value !== null
    ));

    /* ---------- non-reactive geometry and animation state ---------- */

    let sheetEl = null;
    let spacerEl = null;
    let paneEl = null;
    let islandEl = null;
    let sizeObserver = null;
    let contentObserver = null;  // the title rows and the card on show: either changing re-fits the sheet
    let contentMutation = null;
    let watchedCard = null;
    let refitFrame = 0;
    let contentHeight = 0;       // px the sheet needs to show the card on show whole; 0 when there is none to fit
    let anchorsFrame = 0;
    let anchorsTrack = 0;
    let sheetHeight = 0;
    let islandLift = 0;       // px from the pane's bottom edge up to the composer bar's top edge
    let logFloor = 0;         // px the log cannot shrink below (its own vertical padding)
    let animFrame = 0;
    let drag = null;
    let followTimer = 0;
    let followSince = 0;     // when the row of moves the current timer belongs to began
    let flashTimer = 0;
    let restoreTimer = 0;
    let rowFlashTimer = 0;
    let readingLine = 0;
    let anchorTop = NaN;
    let anchorLine = 0;
    let pendingAnchor = null;
    let jumpUntil = 0;
    let seenBlocksStamp = 0;
    let restoreFull = false;
    let restoreAfterAnalysis = false;
    let userMovedSheet = false;
    let tempSnap = null;
    let tempSaved = null;
    let entryPending = false;  // the dock just became the view's: raise its bar once the log has cards

    const chatEl = () => chatContainer?.value || null;
    const logEndState = (log) => ({
        scrollTop: log.scrollTop,
        clientHeight: log.clientHeight,
        scrollHeight: log.scrollHeight,
        slack: STATUS_DOCK_TUNING.endSlack,
    });
    // The stage is the room between the top of the chat pane and the top edge of
    // the composer bar; the sheet can never be taller than that.
    const stageHeight = () => Math.max(0, (paneEl?.clientHeight || 0) - islandLift);
    // The log keeps its own box under the sheet, down to its padding. A taller
    // sheet would not shrink it any further and would start covering it instead.
    const maxSheetHeight = () => Math.max(0, (paneEl?.clientHeight || 0) - logFloor);
    // At the half and full stops the sheet is only as tall as what it has to
    // show (contentHeight, see measureSheetContent), up to the stop's height.
    // A floor with nothing to show is the bar alone (statusDockBarOnly): every
    // open stop is the bar stop's height.
    const snapHeightFor = (snap) => {
        const heights = statusDockSnapHeights(stageHeight(), STATUS_DOCK_TUNING, maxSheetHeight(), contentHeight);
        return statusDockBarOnly.value && snap !== 'closed' ? heights.peek : heights[snap];
    };
    // What the reader can actually read: the log's box extends under the sheet
    // as far as the bar is tall.
    const visibleLogHeight = (log) => Math.max(0, log.clientHeight - islandLift);

    /* ---------- floors ---------- */

    const lastAssistantFloor = () => {
        const list = history();
        for (let i = list.length - 1; i >= 0; i--) {
            if (list[i]?.role === 'assistant') return i;
        }
        return null;
    };

    // A floor that carries cards the dock can show: UI-template panels or a
    // standalone HTML document in the reply.
    const statusDockCandidate = (msg) => !!(
        msg
        && msg.role === 'assistant'
        && !msg.isTriggered
        && !msg.isError
        && (messageHasUiTemplateBlocks(msg) || messageUsesHtmlFrame(msg))
    );

    const latestCardFloor = () => {
        const list = history();
        let seen = 0;
        for (let i = list.length - 1; i >= 0 && seen < STATUS_DOCK_TUNING.recentScanMessages; i--) {
            const msg = list[i];
            if (msg?.role !== 'assistant' || msg.isTriggered) continue;
            seen += 1;
            if (statusDockCandidate(msg)) return i;
        }
        return null;
    };

    const EMPTY_VIEW = Object.freeze({ pending: null, cards: Object.freeze([]), error: false });

    // What the dock shows for a floor: a skeleton while the reply or the
    // variable analysis is still running, otherwise the floor's cards.
    const dockViewFor = (index) => {
        const msg = history()[index];
        if (!msg || msg.role !== 'assistant' || msg.isTriggered || msg.isError) return EMPTY_VIEW;
        // A plain stream leaves no flag on the message itself (2026-12-13 browser
        // run: the newest floor read "no cards on this floor" while its text was
        // still coming in), so the reply being received marks its floor pending.
        const receiving = !!isReceiving?.value && index === lastAssistantFloor();
        if (receiving || isMessageThinkingOrRunning(msg)) return { pending: 'streaming', cards: EMPTY_VIEW.cards, error: false };
        const status = uiTemplateUpdateStatus.value;
        const statusHere = !!msg.id && msg.id === status?.targetMessageId;
        // A retry on a floor that already shows cards keeps them on show.
        if (statusHere && status.state === 'running' && !messageHasUiTemplateBlocks(msg)) {
            return { pending: 'analysis', cards: EMPTY_VIEW.cards, error: false };
        }
        const blocks = msg.uiTemplateBlocks || {};
        const text = getMainText(msg) || '';
        const docked = text ? renderMarkdownDocked(text, msg.role, false, true) : null;
        return {
            pending: null,
            error: statusHere && status.state === 'error',
            cards: assembleStatusDockCards({
                top: blocks.top,
                bottom: blocks.bottom,
                topNames: blocks.topNames,
                bottomNames: blocks.bottomNames,
                html: docked?.cards,
            }),
        };
    };

    const statusDockView = computed(() => dockViewFor(currentFloor.value));
    // The card on show: the one the reader picked, if this floor has it, else
    // the floor's first card — the card author's order. A card carried over
    // from the floor before was tried and dropped (2026-12-16): a reader who
    // never picked a tab would have been kept on one kind of card floor after
    // floor, never seeing each floor's first.
    const statusDockActiveCard = computed(() => {
        const cards = statusDockView.value.cards;
        return cards.find((card) => card.id === activeCardId.value) || cards[0] || null;
    });
    // A floor with nothing to show — no card, and nothing on its way — is the
    // bar alone: every open stop is the bar stop's height, and the chevron has
    // nothing to open. A reply without a status (plain prose, an error reply)
    // is then not covered by a sheet that only says so (2026-12-16, the
    // maintainer's card: a card interaction was answered by the missing-key
    // error, and the sheet stood over half the chat with "no card here").
    const statusDockBarOnly = computed(() => statusDockView.value.pending === null && statusDockView.value.cards.length === 0);

    /* ---------- reading line: which floor the reader is on ---------- */

    const holdReadingLine = () => {
        const log = chatEl();
        anchorTop = log ? log.scrollTop : NaN;
        anchorLine = readingLine;
    };

    const updateReadingLine = () => {
        const log = chatEl();
        if (!log) return;
        const scrollTop = log.scrollTop;
        if (pendingAnchor !== null && performance.now() >= jumpUntil) {
            anchorTop = scrollTop;
            anchorLine = pendingAnchor;
            pendingAnchor = null;
        }
        readingLine = computeReadingLine({
            scrollTop,
            clientHeight: visibleLogHeight(log),
            atEnd: isAtLogEnd(logEndState(log)),
            anchorTop,
            anchorLine,
            tuning: STATUS_DOCK_TUNING,
        });
    };

    // Rendered assistant floors with the bottom edge of their row, in chat order
    // and in content coordinates (px from the top of the log's content).
    const followRows = () => {
        const log = chatEl();
        if (!log) return [];
        const rows = [];
        const base = log.getBoundingClientRect().top - log.scrollTop;
        log.querySelectorAll('[data-chat-index]').forEach((row) => {
            const index = Number(row.dataset.chatIndex);
            if (history()[index]?.role !== 'assistant') return;
            rows.push({ index, bottom: row.getBoundingClientRect().bottom - base });
        });
        return rows;
    };

    // Floors before the render window have no row; the first rendered card floor
    // stands in when the reader is above every card on screen.
    const firstRenderedCardFloor = () => {
        for (const row of followRows()) {
            if (statusDockCandidate(history()[row.index])) return row.index;
        }
        return null;
    };

    const applyFollow = () => {
        followTimer = 0;
        followSince = 0;
        if (!statusDockEnabled.value || !statusDockOpen.value || drag) return;
        if (performance.now() < jumpUntil) { scheduleFollow(); return; }
        updateReadingLine();
        const target = pinnedFloor(pinned.value, latestCardFloor())
            ?? followFloorAt(followRows(), readingLine)
            ?? firstRenderedCardFloor();
        if (target === currentFloor.value) return;
        currentFloor.value = target;
        if (target !== null && unreadFloor.value !== null && target >= unreadFloor.value) unreadFloor.value = null;
    };

    // Trailing: the floor is read once the log has been quiet for the delay. A
    // reply streaming in keeps the log moving for as long as it streams (the
    // reader on the newest line is carried along with every piece), so the wait
    // is capped: the floor is read at the latest followMaxWaits delays after the
    // first move of a row of moves.
    const scheduleFollow = (delay = STATUS_DOCK_TUNING.followDelay) => {
        const now = performance.now();
        if (!followTimer) followSince = now;
        const wait = Math.min(delay, delay * STATUS_DOCK_TUNING.followMaxWaits - (now - followSince));
        clearTimeout(followTimer);
        followTimer = setTimeout(applyFollow, Math.max(0, wait));
    };

    /* ---------- sheet geometry: push the log up instead of covering it ---------- */

    // The sheet is a child of the chat pane and so is the composer bar, which is laid
    // over the log. The sheet sits exactly on the bar's top edge. The
    // stage, the log's floor and the sheet's bottom are read from the layout
    // here, so every stop change in between works from fresh numbers.
    const syncAnchors = () => {
        if (!sheetEl || !paneEl) return;
        // The bar can be swapped for a new element (layout change, remount).
        if (!islandEl || !islandEl.isConnected) {
            islandEl = paneEl.querySelector('.input-area-mobile');
            if (islandEl && sizeObserver) sizeObserver.observe(islandEl);
        }
        const paneBottom = paneEl.getBoundingClientRect().bottom;
        const islandRect = islandEl ? islandEl.getBoundingClientRect() : null;
        islandLift = islandRect && islandRect.height > 0 ? Math.max(0, paneBottom - islandRect.top) : 0;
        sheetEl.style.bottom = `${Math.round(islandLift)}px`;
        const log = chatEl();
        if (log) {
            const style = getComputedStyle(log);
            logFloor = (parseFloat(style.paddingTop) || 0) + (parseFloat(style.paddingBottom) || 0);
        }
    };

    // Every stop change lands here. The spacer is an in-flow box between the
    // log and the sheet, so the log is shortened by exactly what the sheet
    // takes. Not the log's own margin: the log carries transition-all and its
    // margin would trail the sheet for half a second. Driving the move from
    // script (not a CSS transition on the sheet) is what keeps a reader on the
    // newest line: scroll events arrive a frame late, after the log has already
    // shrunk under them.
    const setSheetHeight = (height) => {
        sheetHeight = Math.max(0, height);
        const css = `${Math.round(sheetHeight)}px`;
        if (sheetEl) sheetEl.style.height = css;
        if (spacerEl) spacerEl.style.height = css;
    };

    const cancelSheetAnim = () => {
        if (animFrame) cancelAnimationFrame(animFrame);
        animFrame = 0;
    };

    const applySnapInstant = () => setSheetHeight(snapHeightFor(sheet.value));

    const watchCard = (card) => {
        if (card === watchedCard) return;
        if (watchedCard && contentObserver) contentObserver.unobserve(watchedCard);
        watchedCard = card;
        if (card && contentObserver) contentObserver.observe(card);
    };
    // What the sheet needs to show the card on show whole: its two title rows
    // plus the card. At the half and full stops it is only that tall
    // (statusDockSnapHeights), so a short card leaves no blank band under it
    // (2026-12-13, the maintainer's call).
    //
    // When a card counts as measured. With no card at all (the skeleton, the
    // "no card here" line) the stop decides. A card is fitted once it has a
    // real height: a frame reports its height only after it has loaded, and its
    // first report can be an empty one (4px, measured before its text was
    // parsed) — so a frame without a reported height, and a card under
    // minFittedCardHeight, are "not yet". Until then the sheet keeps the height
    // it has, instead of collapsing first and springing open after it.
    const measureSheetContent = () => {
        let card;                          // undefined while the sheet is off screen
        if (sheetEl && mounted.value) {
            const grab = sheetEl.querySelector('.status-dock__grab');
            const bar = sheetEl.querySelector('.status-dock__bar');
            const body = sheetEl.querySelector('.status-dock__body');
            card = body ? body.querySelector('.status-dock__card') : null;
            watchCard(card);
            const frame = card ? card.querySelector('iframe') : null;
            // a frame starts at "auto" (the browser's default size) and only a
            // reported height is a real one
            const reported = !frame || (!!frame.style.height && frame.style.height !== 'auto');
            const measured = !!card && reported && card.offsetHeight >= STATUS_DOCK_TUNING.minFittedCardHeight;
            if (grab && bar && body && measured) {
                const bodyStyle = getComputedStyle(body);
                contentHeight = (parseFloat(getComputedStyle(sheetEl).borderTopWidth) || 0)
                    + grab.offsetHeight + bar.offsetHeight
                    + (parseFloat(bodyStyle.paddingTop) || 0) + (parseFloat(bodyStyle.paddingBottom) || 0)
                    + card.offsetHeight;
            }
        }
        if (card === null) contentHeight = 0;
        sheetFitsHalf.value = contentHeight > 0 && snapHeightFor('half') >= snapHeightFor('full') - 0.5;
    };

    // The card on show changed height — it landed, was switched to, grew with
    // its variables, or the pointer strip appeared: bring the sheet to the
    // fitted height of its current stop. A sheet under a finger is left alone;
    // the release settles it on the fitted stops.
    const scheduleRefit = () => {
        if (refitFrame) return;
        refitFrame = requestAnimationFrame(() => {
            refitFrame = 0;
            measureSheetContent();
            if (!statusDockOpen.value || drag) return;
            const target = snapHeightFor(sheet.value);
            if (Math.abs(target - sheetHeight) < 1) return;
            const log = chatEl();
            const keep = !!log && isAtLogEnd(logEndState(log));
            animateSheetTo(target, { keep, hold: !keep });
        });
    };
    // A reply that ends without a card (or a jump to a floor without one)
    // turns the sheet into the bar at its stop. Only with a sheet on screen.
    watch(statusDockBarOnly, () => { if (sheetEl) scheduleRefit(); });

    const registerStatusDockSheet = (el) => {
        sheetEl = el || null;
        if (sizeObserver) sizeObserver.disconnect();
        sizeObserver = null;
        if (contentObserver) contentObserver.disconnect();
        contentObserver = null;
        if (contentMutation) contentMutation.disconnect();
        contentMutation = null;
        if (refitFrame) cancelAnimationFrame(refitFrame);
        refitFrame = 0;
        watchedCard = null;
        contentHeight = 0;
        sheetFitsHalf.value = false;
        if (spacerEl) spacerEl.remove();
        spacerEl = null;
        if (!sheetEl) return;
        paneEl = sheetEl.parentElement;
        islandEl = paneEl ? paneEl.querySelector('.input-area-mobile') : null;
        if (paneEl) {
            spacerEl = document.createElement('div');
            spacerEl.className = 'status-dock__spacer';
            spacerEl.setAttribute('aria-hidden', 'true');
            paneEl.insertBefore(spacerEl, sheetEl);
        }
        sheetHeight = 0;
        syncAnchors();
        if (paneEl && typeof ResizeObserver !== 'undefined') {
            sizeObserver = new ResizeObserver(scheduleAnchorSync);
            sizeObserver.observe(paneEl);
            if (islandEl) sizeObserver.observe(islandEl);
            // The title rows and the card on show. The card element comes and
            // goes with the floor, the tab and the skeleton, so the card area's
            // children are watched for changes too.
            contentObserver = new ResizeObserver(scheduleRefit);
            for (const row of sheetEl.querySelectorAll('.status-dock__grab, .status-dock__bar')) contentObserver.observe(row);
            contentMutation = new MutationObserver(scheduleRefit);
            contentMutation.observe(sheetEl.querySelector('.status-dock__body'), { childList: true });
        }
        if (statusDockOpen.value) applySnapInstant(); else setSheetHeight(0);
        scheduleAnchorSync();
        scheduleRefit();
    };

    // Keyboard, rotation, the composer growing or hiding: re-anchor the sheet
    // and re-fit the current stop to the new chat area.
    const scheduleAnchorSync = () => {
        if (anchorsFrame) return;
        anchorsFrame = requestAnimationFrame(() => {
            anchorsFrame = 0;
            syncAnchors();
            if (statusDockOpen.value && !drag && !animFrame) applySnapInstant();
            scheduleFollow();
        });
    };

    // The composer bar rises with a transition when the keyboard opens and
    // no resize event marks its frames: follow it for as long as that takes,
    // so the sheet stays glued to its top edge instead of jumping ahead of it.
    const trackAnchors = (ms = 360) => {
        const until = performance.now() + ms;
        if (anchorsTrack) cancelAnimationFrame(anchorsTrack);
        const step = () => {
            if (!sheetEl) { anchorsTrack = 0; return; }
            syncAnchors();
            if (statusDockOpen.value && !drag && !animFrame) applySnapInstant();
            scheduleFollow();
            anchorsTrack = performance.now() < until ? requestAnimationFrame(step) : 0;
        };
        anchorsTrack = requestAnimationFrame(step);
    };

    // Move the sheet to `to` px, from wherever it is now — one animation, also
    // when it begins in the middle of another (a card that lands while the sheet
    // is opening re-aims it). A reader on the newest line (`keep`) is carried on
    // every frame; any other reader has the text held still under them, which
    // for a sheet growing from the bottom edge only means the reading line must
    // not drift.
    const animateSheetTo = (to, { keep = false, hold = false, done } = {}) => {
        const log = chatEl();
        if (hold) holdReadingLine();
        const from = sheetHeight;
        cancelSheetAnim();
        const settle = () => {
            animFrame = 0;
            setSheetHeight(to);
            if (keep && log) log.scrollTop = log.scrollHeight;
            if (done) done();
            scheduleFollow();
        };
        if (prefersReducedMotion() || Math.abs(to - from) < 1) {
            settle();
            return;
        }
        const started = performance.now();
        const duration = STATUS_DOCK_TUNING.animationMs;
        const tick = (now) => {
            const progress = Math.min(1, (now - started) / duration);
            const eased = 1 - Math.pow(1 - progress, 3);
            setSheetHeight(from + (to - from) * eased);
            if (keep && log) log.scrollTop = log.scrollHeight;
            if (progress < 1) animFrame = requestAnimationFrame(tick);
            else settle();
        };
        animFrame = requestAnimationFrame(tick);
    };

    const setStatusDockSheet = (next, options = {}) => {
        if (!OPEN_SNAPS.includes(next) && next !== 'closed') return;
        // Nothing to show for a card whose dock is off.
        if (next !== 'closed' && !statusDockEnabled.value) return;
        // Anything but the dock's own moves (option `auto`) ends the entry raise.
        if (!options.auto) entryPending = false;
        const previous = sheet.value;
        if (previous === next) return;
        const log = chatEl();
        // A reader sitting on the newest line stays on it while the sheet moves,
        // including the move that first opens the sheet.
        const keep = options.keepBottom != null ? options.keepBottom : !!log && isAtLogEnd(logEndState(log));
        if (!options.silent) userMovedSheet = true;
        sheet.value = next;
        if (next !== 'closed' && !options.transient) lastSnap.value = next;
        mounted.value = true;
        animateSheetTo(snapHeightFor(next), {
            keep,
            // The text not moving under the reader must not change the card on show.
            hold: previous !== 'closed' && !keep,
            done: () => { if (next === 'closed') mounted.value = false; },
        });
    };

    const closeStatusDockSheet = () => setStatusDockSheet('closed', { silent: true });
    const toggleStatusDockSheet = () => setStatusDockSheet(statusDockOpen.value ? 'closed' : lastSnap.value);
    const stepStatusDockSheet = () => {
        // Nothing to open on a floor without a card.
        if (statusDockBarOnly.value) return;
        setStatusDockSheet(stepStatusDockSnap(
            statusDockOpen.value ? sheet.value : lastSnap.value,
            sheetFitsHalf.value,
        ));
    };
    // What the chevron does from here. A tall card at the full stop steps down
    // to half; a card that fits under the half stop has no taller stop to go to,
    // so the open sheet folds to the bar.
    const statusDockSheetFolds = computed(() => statusDockOpen.value && sheet.value !== 'peek'
        && (sheet.value === 'full' || sheetFitsHalf.value));
    const statusDockStepLabel = computed(() => {
        if (statusDockBarOnly.value) return '这一层没有状态栏';
        if (!statusDockSheetFolds.value) return '展开状态栏坞';
        return sheet.value === 'full' && !sheetFitsHalf.value ? '收到半屏' : '收到坞条';
    });

    /* ---------- dragging the sheet ---------- */

    const statusDockPointerDown = (event) => {
        if (event.isPrimary === false) return;
        if (event.button != null && event.button !== 0) return;
        if (event.target?.closest?.('button')) return;
        cancelSheetAnim();
        const log = chatEl();
        const keep = !!log && isAtLogEnd(logEndState(log));
        if (!keep) holdReadingLine();
        drag = {
            startY: event.clientY,
            startHeight: sheetHeight,
            keep,
            moved: false,
            samples: [{ t: performance.now(), y: event.clientY }],
        };
        event.currentTarget?.setPointerCapture?.(event.pointerId);
    };

    const statusDockPointerMove = (event) => {
        if (!drag) return;
        const dy = event.clientY - drag.startY;
        if (Math.abs(dy) > 4) drag.moved = true;
        drag.samples.push({ t: performance.now(), y: event.clientY });
        if (drag.samples.length > 24) drag.samples.shift();
        // The log cannot give up more than its own padding; past that the sheet
        // would only cover it. Nor is it dragged taller than its card: a short
        // card would only show a blank band, and the release would spring back.
        const ceiling = Math.min(stageHeight(), maxSheetHeight(), snapHeightFor('full'));
        const height = Math.min(Math.max(Math.min(STATUS_DOCK_TUNING.minSheetHeight, ceiling), drag.startHeight - dy), ceiling);
        setSheetHeight(height);
        const log = chatEl();
        if (drag.keep && log) log.scrollTop = log.scrollHeight;
    };

    const statusDockPointerUp = () => {
        if (!drag) return;
        const gesture = drag;
        drag = null;
        if (!gesture.moved) {
            stepStatusDockSheet();
            return;
        }
        // Velocity over roughly the last 70 ms, in screen px per ms; positive
        // means the sheet was moving downwards. Measured up to the moment of
        // release: a finger that came to rest before letting go is not a fling.
        const samples = gesture.samples;
        const last = samples[samples.length - 1];
        let velocity = 0;
        if (performance.now() - last.t < 70) {
            let reference = samples[0];
            for (let i = samples.length - 1; i >= 0; i--) {
                if (last.t - samples[i].t >= 70) {
                    reference = samples[i];
                    break;
                }
            }
            velocity = (last.y - reference.y) / Math.max(1, last.t - reference.t);
        }
        setStatusDockSheet(resolveStatusDockSnap({
            height: sheetHeight,
            velocity,
            stageHeight: stageHeight(),
            maxHeight: maxSheetHeight(),
            // a floor without a card only has the bar to settle on
            contentHeight: statusDockBarOnly.value ? 1 : contentHeight,
        }));
    };

    /* ---------- floor navigation ---------- */

    const flashRow = (row) => {
        row.classList.remove('is-status-dock-flash');
        void row.offsetWidth;
        row.classList.add('is-status-dock-flash');
        clearTimeout(rowFlashTimer);
        rowFlashTimer = setTimeout(() => row.classList.remove('is-status-dock-flash'), 1000);
    };

    // The log mounts a window of messages at a time and moves it one batch per
    // call, so a floor outside the window has no row yet. Bring the window
    // over the floor with the log's own loaders; bounded, so a floor that
    // never gets a row cannot loop.
    const bringFloorIntoWindow = async (index) => {
        const rowFor = () => chatEl()?.querySelector(`[data-chat-index="${Number(index)}"]`) || null;
        for (let pass = 0; pass < STATUS_DOCK_TUNING.jumpMaxPasses && !rowFor(); pass++) {
            const log = chatEl();
            const rendered = [...(log?.querySelectorAll('[data-chat-index]') || [])].map((el) => Number(el.dataset.chatIndex));
            if (!log || !rendered.length) return false;
            const upward = index < Math.min(...rendered);
            const loader = upward ? loadEarlierChatMessages : index > Math.max(...rendered) ? loadLaterChatMessages : null;
            if (!loader) return false;
            // Moving the window down cuts the rows off its top. With the viewport
            // sitting there the log's own scroll handler takes that for "reading
            // the earliest messages" and moves the window straight back up, so
            // the end of the log is where the viewport waits while it comes down.
            if (!upward) log.scrollTop = log.scrollHeight;
            await loader();
            // The log's handler may have started a move of its own on the same scroll; let it land.
            await new Promise((resolve) => {
                if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => resolve());
                else setTimeout(resolve, 0);
            });
        }
        return !!rowFor();
    };

    const jumpStatusDockToFloor = async (index) => {
        const log = chatEl();
        if (!log || index == null || index < 0 || index >= history().length) return;
        // Going for another floor is leaving the newest line, from the first batch
        // the window loads on; a jump to the newest one is judged where it lands.
        if (index < history().length - 1) { onNewestLine = false; leaving = false; }
        if (!(await bringFloorIntoWindow(index))) return;
        const row = chatEl()?.querySelector(`[data-chat-index="${Number(index)}"]`);
        if (!row) return;
        // Full screen shows the card only: step down so the text comes into view.
        if (sheet.value === 'full') setStatusDockSheet('half', { silent: true, keepBottom: false });
        jumpUntil = performance.now() + STATUS_DOCK_TUNING.jumpHold;
        // Arriving on a floor shows that floor's card, whatever the read line says.
        const base = log.getBoundingClientRect().top - log.scrollTop;
        const rowRect = row.getBoundingClientRect();
        pendingAnchor = rowRect.bottom - base + 1;
        // The chat header floats over the top of the log; the row lands just
        // under it, where the log's own top padding already keeps text clear.
        const clearance = (parseFloat(getComputedStyle(log).paddingTop) || 0) + 12;
        log.scrollTo({
            top: Math.max(0, rowRect.top - base - clearance),
            behavior: prefersReducedMotion() ? 'auto' : 'smooth',
        });
        flashRow(row);
        scheduleFollow();
    };

    const toggleStatusDockPin = () => {
        if (pinned.value !== null) {
            pinned.value = null;
            anchorTop = NaN;
            applyFollow();
            return;
        }
        if (currentFloor.value === null) return;
        pinned.value = pinTargetFor(currentFloor.value, latestCardFloor());
    };

    const jumpStatusDockToUnread = () => {
        const target = unreadFloor.value;
        if (target === null) return;
        if (typeof pinned.value === 'number') pinned.value = 'latest';
        unreadFloor.value = null;
        jumpStatusDockToFloor(target);
    };

    const selectStatusDockCard = (cardId) => {
        activeCardId.value = cardId;
    };

    // Cards the model wrote as documents are mounted as the same sandboxed
    // frame the log uses; template panels go through <ui-template-frame>.
    const buildStatusDockCardFrame = (card) => (
        card?.kind === 'html' ? createExecutableHtmlIframe(card.html, 'status-dock-frame') : null
    );

    /* ---------- a reply arriving ---------- */

    const blocksStamp = () => {
        const last = history()[lastAssistantFloor()];
        return last?.uiTemplateBlocks?.updatedAt || 0;
    };

    const scheduleRestoreFull = () => {
        if (!restoreFull) return;
        clearTimeout(restoreTimer);
        restoreTimer = setTimeout(() => {
            // The card is not complete until the variable analysis has landed.
            if (uiTemplateUpdateStatus.value?.state === 'running') {
                restoreAfterAnalysis = true;
                return;
            }
            restoreFull = false;
            if (!userMovedSheet && tempSnap === null && sheet.value === 'half') {
                setStatusDockSheet('full', { silent: true, auto: true });
            }
        }, STATUS_DOCK_TUNING.restoreFullDelay);
    };

    const onCardsArrived = (index) => {
        if (!statusDockEnabled.value || index === null) return;
        if (!dockViewFor(index).cards.length) return;
        // The first card since the dock became the view's raises the bar itself.
        openDefaultStop();
        const log = chatEl();
        const verdict = resolveCardArrival({
            open: statusDockOpen.value,
            pinned: pinned.value,
            currentFloor: currentFloor.value,
            arrivalFloor: index,
            atEnd: !!log && isAtLogEnd(logEndState(log)),
        });
        if (verdict === 'refresh') {
            unreadFloor.value = null;
            anchorTop = NaN;
            flashUpdated.value = true;
            clearTimeout(flashTimer);
            flashTimer = setTimeout(() => { flashUpdated.value = false; }, STATUS_DOCK_TUNING.updatedFlashMs);
            scheduleFollow();
            scheduleRestoreFull();
        } else {
            unreadFloor.value = index;
        }
    };

    // The variable analysis rewrites the newest floor's blocks; a swipe between
    // candidates swaps in an older snapshot, which is not an arrival.
    watch(blocksStamp, (stamp) => {
        const fresh = stamp > seenBlocksStamp;
        seenBlocksStamp = stamp;
        if (!fresh) return;
        onCardsArrived(lastAssistantFloor());
        if (restoreAfterAnalysis) {
            restoreAfterAnalysis = false;
            restoreFull = true;
            scheduleRestoreFull();
        }
    });

    watch(() => !!(isGenerating.value || isRemoteGenerating.value), (generating) => {
        if (generating) {
            userMovedSheet = false;
            restoreFull = false;
            restoreAfterAnalysis = false;
            // While the reply streams the text is the point of interest: leave
            // full screen, and come back once the card has landed.
            if (statusDockEnabled.value && sheet.value === 'full') {
                restoreFull = true;
                setStatusDockSheet('half', { silent: true, auto: true });
            }
            return;
        }
        onCardsArrived(lastAssistantFloor());
        refreshSettingVisibility();
    });

    /* ---------- keyboard (D10): the sheet yields to whichever field has the focus ---------- */

    const applyTemporarySnap = (snap) => {
        if (tempSnap === snap) return;
        if (tempSnap === null) tempSaved = sheet.value;
        tempSnap = snap;
        if (statusDockOpen.value && sheet.value !== snap) setStatusDockSheet(snap, { silent: true, transient: true, auto: true });
    };

    watch([isExternalInputFocused, isMobileKeyboardOpen], ([cardField, keyboard]) => {
        // The composer bar moves with a transition here; the sheet follows it.
        nextTick(() => trackAnchors());
        if (!statusDockEnabled.value) return;
        if (cardField) {
            // A field inside a card: the composer bar steps aside, so the
            // card gets the whole chat area.
            applyTemporarySnap('full');
            return;
        }
        if (keyboard) {
            // The app's own composer has the keyboard: keep the dock in reach,
            // out of the way.
            applyTemporarySnap('peek');
            return;
        }
        if (tempSnap === null) return;
        const restore = tempSaved;
        tempSnap = null;
        tempSaved = null;
        if (restore && restore !== 'closed') setStatusDockSheet(restore, { silent: true, auto: true });
    });

    /* ---------- what the recent floors carry (D9) ---------- */

    // Whether any of the recent floors holds a card the dock can show. The same
    // scan decides whether the quick settings offer the switch and whether the
    // dock has anything to raise its bar for.
    const recentFloorsHaveCards = () => {
        const list = history();
        let seen = 0;
        for (let i = list.length - 1; i >= 0 && seen < STATUS_DOCK_TUNING.recentScanMessages; i--) {
            const msg = list[i];
            if (msg?.role !== 'assistant' || msg.isTriggered) continue;
            seen += 1;
            if (messageHasUiTemplateBlocks(msg) || messageUsesHtmlFrame(msg)) return true;
        }
        return false;
    };

    const refreshSettingVisibility = () => {
        settingVisible.value = statusDockSettingVisible({
            enabled: statusDockEnabled.value,
            templateCount: activeUiTemplates.value?.length || 0,
            recentHasCards: recentFloorsHaveCards(),
        });
    };

    /* ---------- session lifecycle ---------- */

    // The dock has just become the view's (card switch, branch switch, app
    // start): its bar goes up as soon as the log shows it has something to
    // hold. With the dock on the cards are no longer in the log, so a closed
    // dock would leave them nowhere at all. A log that is still loading makes
    // this wait for the first change of the log; anything the reader does with
    // the sheet themselves ends it.
    const openDefaultStop = () => {
        if (!entryPending || !statusDockEnabled.value) return;
        // Already up (the reader has just switched the dock on): nothing to raise.
        if (statusDockOpen.value || recentFloorsHaveCards()) {
            entryPending = false;
            if (!statusDockOpen.value) setStatusDockSheet('peek', { silent: true, auto: true });
        }
    };

    // Called once the view's preference is in: raise the bar when the dock is on.
    const armEntry = () => {
        entryPending = statusDockEnabled.value;
        if (entryPending) nextTick(openDefaultStop);
    };

    const resetSession = () => {
        cancelSheetAnim();
        drag = null;
        clearTimeout(followTimer);
        followTimer = 0;
        followSince = 0;
        onNewestLine = true;
        leaving = false;
        clearTimeout(flashTimer);
        clearTimeout(restoreTimer);
        restoreFull = false;
        restoreAfterAnalysis = false;
        tempSnap = null;
        tempSaved = null;
        userMovedSheet = false;
        entryPending = false;
        sheet.value = 'closed';
        lastSnap.value = 'peek';
        mounted.value = false;
        pinned.value = null;
        currentFloor.value = null;
        unreadFloor.value = null;
        activeCardId.value = null;
        flashUpdated.value = false;
        readingLine = 0;
        anchorTop = NaN;
        pendingAnchor = null;
        jumpUntil = 0;
        seenBlocksStamp = blocksStamp();
        setSheetHeight(0);
    };

    watch(() => currentCharacter.value?.uuid || null, (uuid, previous) => {
        resetSession();
        if (!uuid) {
            cardViewPrefs.value = normalizeViewPrefs(null);
            return;
        }
        if (uuid === previous) return;
        const cached = prefsCache.get(uuid);
        if (cached) {
            cardViewPrefs.value = cached;
            armEntry();
            return;
        }
        // No preloaded preference (startup restore, or a path that skipped the
        // switch flow): read it now; it applies a moment later.
        readViewPrefs(uuid).then((prefs) => {
            if (currentCharacter.value?.uuid !== uuid) return;
            prefsCache.set(uuid, prefs);
            cardViewPrefs.value = prefs;
            armEntry();
        });
    }, { flush: 'sync' });

    // The offer depends on the card's templates and on the log, both of which
    // are in place only after the switch has run.
    watch(() => currentCharacter.value?.uuid || null, () => nextTick(refreshSettingVisibility));

    // Branches are separate conversations: the dock closes with the old one
    // and comes back for the new one the same way it does on a card switch.
    watch(activeStoryBranchId, () => {
        resetSession();
        armEntry();
    });

    /* ---------- a reply coming in: keep a reader on the newest line on it ---------- */

    // The log has no follow of its own (2026-12-13, a real send through a local
    // API, with the dock off): what streams in grows on below the composer and
    // the reader's own last line goes down with it. The dock's choreography
    // plays on the floor being read, so with the dock up a reader who is on the
    // newest line when the log grows stays on it. Letting go is scrolling up.
    // What grows the log is not only new text. A finished reply is laid out
    // again (its card becomes a frame, its variable panels are attached) and
    // none of that changes the message, so the rows themselves are watched for
    // size, and only growth at the end of the content counts: a floor that
    // changes above the reader moves the end away from them, it does not put
    // anything new under their last line.
    let onNewestLine = true;
    let logTouched = false;  // a finger is on the log
    let leaving = false;     // ... and has moved up since it came down: the carry waits for the lift
    let lastScrollTop = NaN;
    let clampTop = null;     // the end the log just shrank to under the reader: the browser clamps them onto it
    let growthObserver = null;
    // Whether a resized child of the log is the bottom of the content: the last
    // row, or anything the log keeps under it. A row taken off the log reports
    // an empty rect, and a row added above ends short of the last one.
    const grownAtTheEnd = (target, log) => {
        let lastRow = null;
        for (const child of log.children) if (child.dataset.chatIndex != null) lastRow = child;
        if (!lastRow) return false;
        return target.getBoundingClientRect().bottom >= lastRow.getBoundingClientRect().bottom - 1;
    };
    if (typeof ResizeObserver !== 'undefined') {
        growthObserver = new ResizeObserver((entries) => {
            const log = chatEl();
            if (!log) return;
            // A block that goes away (the "generating" mark before the first
            // piece of a reply) shrinks the log under a reader who is on the
            // end, and the browser clamps their place down onto the new end. By
            // the time that scroll event arrives the reply may have grown the
            // log again, and it would read as a move up (2026-12-13: it did,
            // on the first line of a reply, in one run out of two). The end is
            // noted here, while the shrink is the only change.
            const end = log.scrollHeight - log.clientHeight;
            if (end < lastScrollTop - 1) clampTop = end;
            if (!onNewestLine || leaving || !statusDockEnabled.value || !statusDockOpen.value) return;
            if (entries.some((entry) => grownAtTheEnd(entry.target, log))) log.scrollTop = log.scrollHeight;
        });
    }
    // The rows are direct children of the log and come and go with its render
    // window, so the watched set is rebuilt whenever the log or its length changes.
    // The log itself is watched too: a sheet that opens or closes, a keyboard, a
    // rotation change how much of it shows without touching a row, and the
    // newest line has to stay in sight through that as well (2026-12-13: the
    // sheet's return from the bar to half pushed a reader off the newest line in
    // one run out of five; the sheet's own keep-bottom is decided from the
    // geometry at the moment of the call, when a piece not yet carried had the
    // reader a few pixels short of the end).
    const watchLogRows = () => {
        const log = chatEl();
        if (!log || !growthObserver) return;
        growthObserver.disconnect();
        growthObserver.observe(log);
        for (const row of log.children) growthObserver.observe(row);
    };

    // The reader lets go by scrolling up, and that is the only thing read as
    // "away from the newest line". The carry along above fires a scroll event
    // too, and the log may have grown again by the time it does: a place taken
    // from the geometry alone called a carried reader lost (2026-12-13: a reply
    // streaming in dropped the reader on its first lines).
    const onLogScroll = () => {
        const log = chatEl();
        if (!log) return;
        const top = log.scrollTop;
        const state = logEndState(log);
        const clamped = clampTop !== null && Math.abs(top - clampTop) <= 1;
        clampTop = null;
        // Moved up, and not merely clamped onto the end (which is where a taller
        // log or shorter content leaves a reader who was on the newest line).
        if (!clamped && top < lastScrollTop - 2 && state.scrollHeight - state.clientHeight - top > 1) {
            // A finger may still come back down, so whether this was letting go
            // is decided when it lifts; a wheel or a trackpad means it at once.
            if (logTouched) leaving = true; else onNewestLine = false;
        } else if (!leaving && isAtLogEnd(state)) {
            onNewestLine = true;
        }
        lastScrollTop = top;
        scheduleFollow();
    };
    const onLogTouchStart = () => {
        logTouched = true;
        leaving = false;
    };
    const onLogTouchEnd = () => {
        logTouched = false;
        if (!leaving) return;
        leaving = false;
        const log = chatEl();
        onNewestLine = !!log && isAtLogEnd(logEndState(log));
    };
    watch(chatContainer, (log, previous) => {
        previous?.removeEventListener?.('scroll', onLogScroll);
        previous?.removeEventListener?.('touchstart', onLogTouchStart);
        previous?.removeEventListener?.('touchend', onLogTouchEnd);
        previous?.removeEventListener?.('touchcancel', onLogTouchEnd);
        log?.addEventListener?.('scroll', onLogScroll, { passive: true });
        log?.addEventListener?.('touchstart', onLogTouchStart, { passive: true });
        log?.addEventListener?.('touchend', onLogTouchEnd, { passive: true });
        log?.addEventListener?.('touchcancel', onLogTouchEnd, { passive: true });
        // A log that just appeared is where the app put it: on its newest line.
        onNewestLine = true;
        lastScrollTop = NaN;
        clampTop = null;
        nextTick(watchLogRows);
    });

    // The keyboard changes the visual viewport in steps and the composer bar
    // answers each step with a transition: follow it through the whole move.
    // This composable lives as long as the app, so the listeners are never taken off.
    if (typeof window !== 'undefined') {
        window.addEventListener('resize', () => trackAnchors(), { passive: true });
        window.visualViewport?.addEventListener?.('resize', () => trackAnchors(), { passive: true });
    }

    // A different conversation length means messages were added, removed or
    // loaded: the newest floor's blocks are whatever they are, not an arrival.
    watch(() => history().length, () => {
        nextTick(watchLogRows);
        seenBlocksStamp = blocksStamp();
        scheduleFollow();
        refreshSettingVisibility();
        openDefaultStop();
    });

    /* ---------- the per-card switch ---------- */

    const toggleStatusDock = () => {
        const char = currentCharacter.value;
        const prefs = { ...cardViewPrefs.value, statusDock: !cardViewPrefs.value.statusDock };
        cardViewPrefs.value = prefs;
        if (char?.uuid) {
            prefsCache.set(char.uuid, prefs);
            setScopedStoredValue(VIEW_PREFS_KEY, char.uuid, prefs, { clone: false })
                .catch((error) => console.error('Failed to save view prefs:', error));
        }
        if (prefs.statusDock) {
            // D4: the dock opens on its bar, so the reader finds it.
            setStatusDockSheet('peek', { silent: true });
            scheduleFollow(0);
        } else {
            resetSession();
        }
        // Once on, the switch stays offered even if the log stops showing cards.
        refreshSettingVisibility();
    };

    return {
        // preference
        statusDockEnabled,
        statusDockSettingVisible: settingVisible,
        toggleStatusDock,
        preloadCardViewPrefs,
        copyCardViewPrefs,
        // sheet state
        statusDockSheet: sheet,
        statusDockOpen,
        statusDockMounted: mounted,
        statusDockSheetFolds,
        statusDockStepLabel,
        statusDockBarOnly,
        statusDockEntryDot,
        statusDockPinned: pinned,
        statusDockCurrentFloor: currentFloor,
        statusDockUnreadFloor: unreadFloor,
        statusDockFlashUpdated: flashUpdated,
        statusDockView,
        statusDockActiveCard,
        // sheet actions
        registerStatusDockSheet,
        setStatusDockSheet,
        closeStatusDockSheet,
        toggleStatusDockSheet,
        stepStatusDockSheet,
        statusDockPointerDown,
        statusDockPointerMove,
        statusDockPointerUp,
        toggleStatusDockPin,
        jumpStatusDockToFloor,
        jumpStatusDockToUnread,
        selectStatusDockCard,
        buildStatusDockCardFrame,
        // per-message helpers for the log
        statusDockCandidate,
    };
}
