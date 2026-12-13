// status-dock — pure logic behind the status dock, the per-card home
// for the cards a reply carries (UI-template panels and the reply's own HTML
// documents). No DOM, no Vue: every function here is plain data in, plain data
// out, so node --test can import the module directly (tests/status-dock-logic).
//
// The dock is a sheet at the bottom of the chat area with three open stops
// (peek / half / full) plus closed. It pushes the chat log up instead of
// covering it and follows the floor the reader is on. Orchestration, DOM
// measuring and the frame-driven sheet animation live in
// composables/useStatusDock.mjs; this file owns the rules.

export const STATUS_DOCK_SNAPS = Object.freeze(['closed', 'peek', 'half', 'full']);

export const STATUS_DOCK_TUNING = Object.freeze({
    peekHeight: 106,          // px: handle + title row + the top edge of the card
    halfRatio: 0.46,          // share of the chat area at the half stop
    minChatVisible: 120,      // px of chat that must stay visible above an open sheet
    minSheetHeight: 44,       // px: the sheet cannot be dragged thinner than its title row
    flingVelocity: 0.45,      // screen px per ms above which a release keeps going one stop
    readLineRatio: 0.62,      // a floor's card "arrives" once its row passes this line
    endSlack: 40,             // px from the end of the log that still counts as "at the end"
    anchorSlack: 48,          // px the reader may drift before the reading line follows again
    followDelay: 130,         // ms of scroll silence before the dock changes floor
    followMaxWaits: 3,        // a log that keeps moving (a reply streaming in) is read after this many delays
    minFittedCardHeight: 24,  // px: a card under this has not reported its height yet (a frame's first report is an empty one)
    jumpHold: 900,            // ms after a jump during which the reading line stays on the target
    jumpMaxPasses: 60,        // render-window batches a jump may move to reach its floor
    animationMs: 280,
    updatedFlashMs: 1700,
    restoreFullDelay: 900,
    recentScanMessages: 20,   // assistant floors scanned for cards when deciding setting visibility
    titleMaxLength: 16,
});

const clamp = (value, lo, hi) => Math.max(lo, Math.min(hi, value));
const tuningOf = (tuning) => ({ ...STATUS_DOCK_TUNING, ...(tuning || {}) });

// Height of every stop for a chat area `stageHeight` px tall (measured with the
// sheet closed: from the top of the chat pane to the top edge of the composer
// bar). No stop takes more than `maxHeight`, the largest sheet that still
// leaves the log its own floor, and every open stop leaves minChatVisible px
// of chat above the sheet when the stage allows it.
//
// `contentHeight` is what the sheet needs to show the card on show whole: its
// title rows plus the card. Given, the half and full stops are only that tall,
// so a short card leaves no blank band under it (never shorter than the bar,
// never taller than the stop). Left out, the stops are used as they are.
export function statusDockSnapHeights(stageHeight, tuning, maxHeight = Infinity, contentHeight = 0) {
    const t = tuningOf(tuning);
    const stage = Math.max(0, Number(stageHeight) || 0);
    const limit = Number.isFinite(maxHeight) ? Math.max(0, maxHeight) : Infinity;
    const room = Math.max(0, Math.min(stage - t.minChatVisible, limit));
    const peek = Math.min(t.peekHeight, room);
    const fit = (stop) => {
        if (!(contentHeight > 0)) return stop;
        return Math.min(stop, Math.max(peek, Math.round(contentHeight)));
    };
    return {
        closed: 0,
        peek,
        half: fit(Math.min(Math.round(stage * t.halfRatio), room)),
        full: fit(room),
    };
}

// Stop the sheet settles on when released. `height` is where the finger let go
// and `velocity` is in screen px per ms (positive = the sheet was moving
// downwards). The nearest stop wins; a release with speed goes exactly one stop
// further in that direction, counted from the nearest stop — so a long drag is
// never snapped back and a flick never jumps two stops. `contentHeight` fits
// the stops the way statusDockSnapHeights does.
export function resolveStatusDockSnap({ height, velocity = 0, stageHeight, maxHeight, contentHeight = 0, tuning }) {
    const t = tuningOf(tuning);
    const heights = statusDockSnapHeights(stageHeight, t, maxHeight, contentHeight);
    let nearest = 0;
    STATUS_DOCK_SNAPS.forEach((snap, i) => {
        if (Math.abs(height - heights[snap]) < Math.abs(height - heights[STATUS_DOCK_SNAPS[nearest]])) nearest = i;
    });
    const direction = velocity > t.flingVelocity ? -1 : velocity < -t.flingVelocity ? 1 : 0;
    return STATUS_DOCK_SNAPS[clamp(nearest + direction, 0, STATUS_DOCK_SNAPS.length - 1)];
}

// Stop reached by tapping the handle or the title row. While the card on show
// fits under the half stop (`fitsHalf`), half and full are the same sheet: an
// open sheet then folds to the bar instead of stepping to its twin.
export function stepStatusDockSnap(snap, fitsHalf = false) {
    if (fitsHalf && snap !== 'closed') return snap === 'peek' ? 'full' : 'peek';
    if (snap === 'full') return 'half';
    if (snap === 'peek' || snap === 'half') return 'full';
    return 'peek';
}

export function isAtLogEnd({ scrollTop, clientHeight, scrollHeight, slack }) {
    return scrollHeight - scrollTop - clientHeight <= (slack ?? STATUS_DOCK_TUNING.endSlack);
}

// Where the reader has read to, in content coordinates (px from the top of the
// log). The line only moves when the text moves under the reader's eye: at the
// end of the log everything on screen counts as read, and within anchorSlack of
// `anchorTop` it stays on `anchorLine` — a sheet move or a viewport change that
// leaves the text in place must not change the card on show.
export function computeReadingLine({ scrollTop, clientHeight, atEnd, anchorTop, anchorLine, tuning }) {
    const t = tuningOf(tuning);
    if (atEnd) return scrollTop + clientHeight;
    if (Number.isFinite(anchorTop) && Math.abs(scrollTop - anchorTop) < t.anchorSlack) return anchorLine;
    return scrollTop + clientHeight * t.readLineRatio;
}

// The floor the dock shows while following: the last assistant floor whose row
// ends above the reading line. `rows` are { index, bottom } for the rendered
// assistant floors in chat order; floors outside the render window have no row
// and are skipped — they sit above everything that is rendered.
export function followFloorAt(rows, readingLine) {
    let pick = null;
    for (const row of rows || []) {
        if (!(row.bottom <= readingLine)) break;
        pick = row.index;
    }
    return pick;
}

// Pinning on the newest card floor means "always the newest": later cards keep
// arriving there. Pinning anywhere else freezes that floor.
export function pinTargetFor(floor, latestCardFloor) {
    return floor === latestCardFloor ? 'latest' : floor;
}

export function pinnedFloor(pinned, latestCardFloor) {
    if (pinned === 'latest') return latestCardFloor ?? null;
    return typeof pinned === 'number' ? pinned : null;
}

// What the dock does when a new card lands on `arrivalFloor`: update the card on
// show when the reader is looking at it, otherwise raise the unread pointer.
export function resolveCardArrival({ open, pinned, currentFloor, arrivalFloor, atEnd }) {
    const following = pinned === 'latest'
        || (pinned === null && (currentFloor === arrivalFloor || !!atEnd));
    return open && following ? 'refresh' : 'unread';
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const decodeEntities = (text) => String(text).replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, entity) => {
    if (entity[0] !== '#') return ENTITIES[entity.toLowerCase()] ?? match;
    const code = entity[1].toLowerCase() === 'x' ? parseInt(entity.slice(2), 16) : parseInt(entity.slice(1), 10);
    return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
});

// Title of an HTML card, which carries no name of its own: the document title,
// else the first heading, else the fallback.
export function deriveHtmlCardTitle(html, fallback = '') {
    const source = String(html || '');
    const titled = source.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i)
        || source.match(/<h[1-6]\b[^>]*>([\s\S]*?)<\/h[1-6]>/i);
    const title = titled ? decodeEntities(titled[1]).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim() : '';
    if (!title) return fallback;
    const max = STATUS_DOCK_TUNING.titleMaxLength;
    return title.length > max ? `${title.slice(0, max - 1)}…` : title;
}

// The cards of one floor in a fixed order: top panels, the reply's own HTML
// cards in text order, bottom panels. Panels without a recorded name and HTML
// cards without a title fall back to their position in the list.
export function assembleStatusDockCards({ top, bottom, topNames, bottomNames, html } = {}) {
    const list = (value) => (Array.isArray(value) ? value.filter((item) => typeof item === 'string' && item) : []);
    let position = 0;
    const panels = (prefix, items, names) => list(items).map((cardHtml, i) => {
        position += 1;
        return {
            id: `${prefix}:${i}`,
            kind: 'panel',
            html: cardHtml,
            label: (Array.isArray(names) && names[i]) || `卡片 ${position}`,
        };
    });
    const documents = (items) => list(items).map((cardHtml, i) => {
        position += 1;
        return { id: `html:${i}`, kind: 'html', html: cardHtml, label: deriveHtmlCardTitle(cardHtml, `卡片 ${position}`) };
    });
    // Numbered in display order, so the three groups are built in that order too.
    const topCards = panels('t', top, topNames);
    const htmlCards = documents(html);
    const bottomCards = panels('b', bottom, bottomNames);
    return [...topCards, ...htmlCards, ...bottomCards];
}

// Per-card view preferences as stored under the card-level `view_prefs` key.
// Unknown fields survive so later preferences can share the key; a value that
// is not an object (missing, corrupt) reads as all-defaults.
export function normalizeViewPrefs(raw) {
    let source = raw;
    if (typeof source === 'string') {
        try { source = JSON.parse(source); } catch { source = null; }
    }
    const prefs = source && typeof source === 'object' && !Array.isArray(source) ? { ...source } : {};
    prefs.statusDock = prefs.statusDock === true;
    return prefs;
}

// The quick-settings row is offered only for a card that actually produces
// cards (or already has the dock on): cards the reader never sees must not pay
// for a switch.
export function statusDockSettingVisible({ enabled, templateCount, recentHasCards }) {
    return !!(enabled || (Number(templateCount) || 0) > 0 || !!recentHasCards);
}
