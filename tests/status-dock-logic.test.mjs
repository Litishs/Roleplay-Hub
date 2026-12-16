// Status dock pure-logic tests. The design record is the status dock plan
// under documents/ (not tracked).
// Covers the DOM-free rules in src/modules/status-dock.mjs: snap heights and
// release resolution, the reading line, card arrival, pin targets, card
// assembly and naming, view-preference normalisation and setting visibility.
// Wiring contracts live in tests/status-dock-contract.test.mjs.

import assert from 'node:assert/strict';
import test from 'node:test';

import {
    STATUS_DOCK_SNAPS,
    STATUS_DOCK_TUNING,
    assembleStatusDockCards,
    computeReadingLine,
    deriveHtmlCardTitle,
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
} from '../src/modules/status-dock.mjs';

const STAGE = 620;
const heights = statusDockSnapHeights(STAGE);
const release = (over) => resolveStatusDockSnap({ velocity: 0, stageHeight: STAGE, ...over });

test('snap heights: peek is the tuning constant, half is a share of the stage, full leaves a strip of chat', () => {
    assert.deepEqual(heights, {
        closed: 0,
        peek: STATUS_DOCK_TUNING.peekHeight,
        half: Math.round(STAGE * STATUS_DOCK_TUNING.halfRatio),
        full: STAGE - STATUS_DOCK_TUNING.minChatVisible,
    });
    assert.equal(STATUS_DOCK_SNAPS.join(), 'closed,peek,half,full');
});

test('snap heights: a short stage keeps a readable strip of chat above the sheet', () => {
    const tiny = statusDockSnapHeights(160);
    assert.equal(tiny.full, 40);
    assert.ok(tiny.peek <= 160 - STATUS_DOCK_TUNING.minChatVisible, 'peek must leave the chat strip visible');
    assert.ok(tiny.half <= 160 - STATUS_DOCK_TUNING.minChatVisible, 'half must leave the chat strip visible');
    assert.deepEqual(statusDockSnapHeights(0), { closed: 0, peek: 0, half: 0, full: 0 });
    assert.deepEqual(statusDockSnapHeights(undefined), { closed: 0, peek: 0, half: 0, full: 0 });
});

test('snap heights: maxHeight is a hard cap on every open stop', () => {
    // the log cannot shrink past its own padding (2026-12-13 device finding):
    // a 844px pane with a 264px log floor and a 126px composer island
    const capped = statusDockSnapHeights(718, undefined, 580);
    assert.deepEqual(capped, { closed: 0, peek: 106, half: 330, full: 580 });
    // a lower cap pulls half and peek down with it; nothing exceeds the cap
    const squeezed = statusDockSnapHeights(718, undefined, 200);
    assert.deepEqual(squeezed, { closed: 0, peek: 106, half: 200, full: 200 });
    assert.deepEqual(statusDockSnapHeights(718, undefined, 60), { closed: 0, peek: 60, half: 60, full: 60 });
    assert.deepEqual(statusDockSnapHeights(718, undefined, 0), { closed: 0, peek: 0, half: 0, full: 0 });
    // without a cap the stage minus the chat strip is the limit
    assert.equal(statusDockSnapHeights(718).full, 598);
    assert.equal(resolveStatusDockSnap({ height: 560, velocity: 0, stageHeight: 718, maxHeight: 580 }), 'full');
});

test('release: a slow release settles on the nearest stop', () => {
    assert.equal(release({ height: heights.peek + 8 }), 'peek');
    assert.equal(release({ height: heights.half - 6 }), 'half');
    assert.equal(release({ height: heights.full - 10 }), 'full');
    assert.equal(release({ height: 30 }), 'closed');
});

test('release: a fling moves exactly one stop from the nearest stop', () => {
    // upwards fling from half lands on full even when the finger barely moved
    assert.equal(release({ height: heights.half + 30, velocity: -1.2 }), 'full');
    // downwards fling from half lands on peek even when the finger barely moved
    assert.equal(release({ height: heights.half - 30, velocity: 1.2 }), 'peek');
    // dragged away from the starting stop, then flicked back: one stop from where it is
    assert.equal(release({ height: heights.full - 40, velocity: 2 }), 'half');
    assert.equal(release({ height: heights.peek + 30, velocity: -2 }), 'half');
});

test('release: a long drag is never snapped back by the flick direction', () => {
    // dragged from peek almost to full and still moving up: it keeps going to full, not back a stop
    assert.equal(release({ height: heights.full - 5, velocity: -2 }), 'full');
    // dragged from full almost to closed and still moving down: it closes
    assert.equal(release({ height: 25, velocity: 2 }), 'closed');
});

test('release: the stops at either end clamp', () => {
    assert.equal(resolveStatusDockSnap({ height: heights.full - 4, velocity: -3, stageHeight: STAGE }), 'full');
    assert.equal(resolveStatusDockSnap({ height: 20, velocity: 3, stageHeight: STAGE }), 'closed');
    assert.equal(resolveStatusDockSnap({ height: 24, velocity: 0, stageHeight: STAGE }), 'closed');
});

test('a velocity under the fling threshold is a plain release', () => {
    assert.equal(release({ height: heights.half + 40, velocity: -STATUS_DOCK_TUNING.flingVelocity }), 'half');
    assert.equal(release({ height: heights.half + 40, velocity: -STATUS_DOCK_TUNING.flingVelocity - 0.01 }), 'full');
});

test('tapping the handle steps peek -> full, half -> full and full -> half', () => {
    assert.equal(stepStatusDockSnap('peek'), 'full');
    assert.equal(stepStatusDockSnap('half'), 'full');
    assert.equal(stepStatusDockSnap('full'), 'half');
});

// --- fitted stops (2026-12-13, the maintainer's call: a short card leaves no
// blank band under it) -------------------------------------------------------

test('fitted stops: half and full are only as tall as the card on show, within the stop', () => {
    // a short card: title rows and card together need 230px, under the half stop
    const short = statusDockSnapHeights(STAGE, undefined, Infinity, 230);
    assert.deepEqual(short, { closed: 0, peek: 106, half: 230, full: 230 }, 'half and full are the same sheet');
    // a card between the two stops: half stays the stop, full shrinks to the card
    const middle = statusDockSnapHeights(STAGE, undefined, Infinity, 400);
    assert.deepEqual(middle, { closed: 0, peek: 106, half: 285, full: 400 });
    // a tall card gets the whole of both stops
    const tall = statusDockSnapHeights(STAGE, undefined, Infinity, 900);
    assert.deepEqual(tall, heights);
    // never shorter than the bar, and a fractional height is rounded
    assert.deepEqual(statusDockSnapHeights(STAGE, undefined, Infinity, 40), { closed: 0, peek: 106, half: 106, full: 106 });
    assert.equal(statusDockSnapHeights(STAGE, undefined, Infinity, 230.6).half, 231);
    // no card height: the stops are used as they are
    assert.deepEqual(statusDockSnapHeights(STAGE, undefined, Infinity, 0), heights);
    assert.deepEqual(statusDockSnapHeights(STAGE, undefined, Infinity, undefined), heights);
});

test('fitted stops: the cap and the chat strip still hold', () => {
    assert.deepEqual(statusDockSnapHeights(718, undefined, 200, 230), { closed: 0, peek: 106, half: 200, full: 200 });
    assert.deepEqual(statusDockSnapHeights(160, undefined, Infinity, 230), statusDockSnapHeights(160));
    assert.deepEqual(statusDockSnapHeights(160, undefined, Infinity, 30), { closed: 0, peek: 40, half: 40, full: 40 });
});

test('fitted stops: a release is settled on the fitted stops', () => {
    // dragged up as far as a short card allows (230px, 55px short of the half
    // stop): the open sheet, not the bar
    assert.equal(release({ height: 230, contentHeight: 230 }), 'half');
    assert.equal(release({ height: 180, contentHeight: 230 }), 'half');
    // below the middle between the bar and the fitted sheet it is the bar
    assert.equal(release({ height: 160, contentHeight: 230 }), 'peek');
    // a card that keeps half and full apart gets the usual nearest-stop rule
    assert.equal(release({ height: 400, contentHeight: 400 }), 'full');
    assert.equal(release({ height: 330, contentHeight: 400 }), 'half');
});

test('tapping the handle on a card that fits under the half stop folds the sheet', () => {
    assert.equal(stepStatusDockSnap('peek', true), 'full', 'the bar still opens');
    assert.equal(stepStatusDockSnap('full', true), 'peek', '…and folds back to the bar');
    assert.equal(stepStatusDockSnap('half', true), 'peek', 'half is the same sheet: no step to its twin');
    assert.equal(stepStatusDockSnap('closed', true), 'peek');
    assert.equal(stepStatusDockSnap('full', false), 'half', 'a tall card still steps down to half');
});

test('end of log: anything within the slack of the bottom counts as the end', () => {
    assert.equal(isAtLogEnd({ scrollTop: 960, clientHeight: 400, scrollHeight: 1360 }), true);
    assert.equal(isAtLogEnd({ scrollTop: 925, clientHeight: 400, scrollHeight: 1360 }), true);
    assert.equal(isAtLogEnd({ scrollTop: 880, clientHeight: 400, scrollHeight: 1360 }), false);
    // the slack is the tuning constant
    assert.equal(isAtLogEnd({ scrollTop: 1360 - 400 - STATUS_DOCK_TUNING.endSlack, clientHeight: 400, scrollHeight: 1360 }), true);
});

test('reading line: at the end of the log everything on screen counts as read', () => {
    assert.equal(computeReadingLine({ scrollTop: 960, clientHeight: 400, atEnd: true }), 1360);
});

test('reading line: a floor\'s card arrives once its row passes the read line', () => {
    assert.equal(
        computeReadingLine({ scrollTop: 500, clientHeight: 400, atEnd: false }),
        500 + 400 * STATUS_DOCK_TUNING.readLineRatio,
    );
});

test('reading line: stays anchored while the reader is within the slack, then follows', () => {
    const anchored = computeReadingLine({ scrollTop: 300, clientHeight: 200, atEnd: false, anchorTop: 280, anchorLine: 640 });
    assert.equal(anchored, 640, 'a viewport change that leaves the text in place must not move the line');
    const moved = computeReadingLine({ scrollTop: 400, clientHeight: 200, atEnd: false, anchorTop: 280, anchorLine: 640 });
    assert.equal(moved, 400 + 200 * STATUS_DOCK_TUNING.readLineRatio);
    // without an anchor the line is derived from the viewport
    assert.equal(computeReadingLine({ scrollTop: 300, clientHeight: 200, atEnd: false, anchorTop: NaN, anchorLine: 640 }), 300 + 200 * STATUS_DOCK_TUNING.readLineRatio);
});

test('follow: the floor shown is the last assistant floor that ends above the reading line', () => {
    const rows = [{ index: 1, bottom: 300 }, { index: 3, bottom: 620 }, { index: 5, bottom: 980 }];
    assert.equal(followFloorAt(rows, 100), null, 'nothing read yet');
    assert.equal(followFloorAt(rows, 300), 1);
    assert.equal(followFloorAt(rows, 700), 3);
    assert.equal(followFloorAt(rows, 5000), 5);
    assert.equal(followFloorAt([], 5000), null);
    assert.equal(followFloorAt(undefined, 5000), null);
});

test('arrival: the card on show updates only while the reader is looking at it', () => {
    const base = { open: true, pinned: null, currentFloor: 8, arrivalFloor: 10, atEnd: false };
    assert.equal(resolveCardArrival(base), 'unread', 'reading an older floor with the dock open');
    assert.equal(resolveCardArrival({ ...base, currentFloor: 10 }), 'refresh');
    assert.equal(resolveCardArrival({ ...base, atEnd: true }), 'refresh');
    assert.equal(resolveCardArrival({ ...base, open: false }), 'unread', 'closed dock raises the pointer on the entry button');
    assert.equal(resolveCardArrival({ ...base, pinned: 8 }), 'unread', 'pinned on an older floor');
    assert.equal(resolveCardArrival({ ...base, pinned: 'latest', currentFloor: 2 }), 'refresh', 'pinned on the newest card');
});

test('pin: pinning the newest card floor tracks the newest, any other floor freezes', () => {
    assert.equal(pinTargetFor(10, 10), 'latest');
    assert.equal(pinTargetFor(4, 10), 4);
    assert.equal(pinnedFloor('latest', 10), 10);
    assert.equal(pinnedFloor('latest', null), null);
    assert.equal(pinnedFloor(4, 10), 4);
    assert.equal(pinnedFloor(null, 10), null);
});

test('cards: top panels, then the reply\'s HTML cards in text order, then bottom panels', () => {
    const cards = assembleStatusDockCards({
        top: ['<p>top</p>'],
        topNames: ['状态栏'],
        html: ['<!doctype html><html><head><title>背包</title></head><body></body></html>', '<div>x</div>'],
        bottom: ['<p>b1</p>', '<p>b2</p>'],
        bottomNames: ['好感度'],
    });
    assert.deepEqual(cards.map((card) => card.id), ['t:0', 'html:0', 'html:1', 'b:0', 'b:1']);
    assert.deepEqual(cards.map((card) => card.label), ['状态栏', '背包', '卡片 3', '好感度', '卡片 5']);
    assert.deepEqual(cards.map((card) => card.kind), ['panel', 'html', 'html', 'panel', 'panel']);
    assert.equal(cards[0].html, '<p>top</p>');
});

test('cards: empty, missing and non-string entries never reach the list', () => {
    assert.deepEqual(assembleStatusDockCards({}), []);
    assert.deepEqual(assembleStatusDockCards({ top: ['', null, 7], html: 'not-a-list', bottom: [] }), []);
    assert.equal(assembleStatusDockCards({ top: [undefined, '<p>a</p>'] })[0].label, '卡片 1');
});

test('titles: document title first, then the first heading, then the fallback', () => {
    assert.equal(deriveHtmlCardTitle('<html><head><title> 好感度面板 </title></head></html>'), '好感度面板');
    assert.equal(deriveHtmlCardTitle('<h2 class="x">任务 <b>清单</b></h2>'), '任务 清单');
    assert.equal(deriveHtmlCardTitle('<h1>&#29289;&#x54C1;&amp;bag</h1>'), '物品&bag');
    assert.equal(deriveHtmlCardTitle('<div>no title</div>', '卡片 2'), '卡片 2');
    assert.equal(deriveHtmlCardTitle('', '卡片 9'), '卡片 9');
    assert.equal(deriveHtmlCardTitle(undefined), '');
});

test('titles: long titles are cut with an ellipsis, short ones are untouched', () => {
    const max = STATUS_DOCK_TUNING.titleMaxLength;
    assert.equal(deriveHtmlCardTitle(`<title>${'x'.repeat(max)}</title>`).length, max);
    const cut = deriveHtmlCardTitle(`<title>${'y'.repeat(60)}</title>`);
    assert.equal(cut.length, max);
    assert.ok(cut.endsWith('…'));
});

test('view prefs: a missing or corrupt value reads as all-defaults, unknown fields survive', () => {
    assert.deepEqual(normalizeViewPrefs(null), { statusDock: false });
    assert.deepEqual(normalizeViewPrefs('not json'), { statusDock: false });
    assert.deepEqual(normalizeViewPrefs([true]), { statusDock: false });
    assert.deepEqual(normalizeViewPrefs({ statusDock: true }), { statusDock: true });
    assert.deepEqual(normalizeViewPrefs({ statusDock: 'yes' }), { statusDock: false });
    assert.deepEqual(normalizeViewPrefs({ statusDock: true, futurePref: 3 }), { statusDock: true, futurePref: 3 });
    assert.deepEqual(normalizeViewPrefs(JSON.stringify({ statusDock: true })), { statusDock: true });
});

test('setting visibility: only a card that produces cards (or has the dock on) is offered the switch', () => {
    assert.equal(statusDockSettingVisible({ enabled: false, templateCount: 0, recentHasCards: false }), false);
    assert.equal(statusDockSettingVisible({ enabled: true, templateCount: 0, recentHasCards: false }), true);
    assert.equal(statusDockSettingVisible({ enabled: false, templateCount: 2, recentHasCards: false }), true);
    assert.equal(statusDockSettingVisible({ enabled: false, templateCount: 0, recentHasCards: true }), true);
});
