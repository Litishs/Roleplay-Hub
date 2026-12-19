// M3 world info steward contracts: sticky retention replayed across
// generations on the REAL scan stage, the sticky store's unit behavior, and
// the wiring contracts for the fields/settings added with the steward
// milestones. Recursion / anti-loop / title-trigger groups extend this file
// in their own commits (plan §M3 exit: four replay groups).

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
    buildWorldInfoScan,
    WI_RECURSION_DEFAULT_DEPTH,
    WI_RECURSION_MAX_DEPTH
} from '../src/composables/send-pipeline/world-info-scan.mjs';
import {
    WI_STICKY_DEFAULT_TURNS,
    WI_STICKY_MAX_TURNS,
    noteWorldInfoSticky,
    peekWorldInfoSticky
} from '../src/modules/world-info-sticky.mjs';

// --- fixtures ---------------------------------------------------------------

const makeSettings = (overrides = {}) => ({ scanDepth: 2, maxDepth: 0, stickyTurns: 2, ...overrides });

const stickyEntry = () => ({
    comment: '咖啡店店长',
    keys: ['林默'],
    content: '店长林默的设定：沉默寡言，记得每位常客的口味。',
    enabled: true,
    position: 'global_note',
    order: 100
});

const controlEntry = () => ({
    comment: '无关条目',
    keys: ['绝不出现的触发词'],
    content: '不会被触发的内容。',
    enabled: true,
    position: 'global_note',
    order: 100
});

// One generation = user message scanned (assistant reply lands after the
// scan, as in the real pipeline) and never echoes the trigger keys.
const runGeneration = ({ history, entries, settings, userText }) => {
    history.push({ role: 'user', content: userText });
    const stage = buildWorldInfoScan({
        entries,
        worldInfoSettings: settings,
        postprocessedChatContents: history.map(m => m.content),
        stickyHistory: history,
        getWorldInfoTokenBudget: () => 0,
        estimateTokens: () => 10,
        requestDiagnostic: null
    });
    history.push({ role: 'assistant', content: '（回应内容，不含任何触发词。）' });
    return stage;
};

const isIn = (stage, entry) => stage.budgetedEntries.includes(entry);

// --- sticky store unit behavior ---------------------------------------------

test('sticky store: note/peek roundtrip, monotonic window, guards', () => {
    const history = [];
    const entry = { id: 'e1' };
    noteWorldInfoSticky(history, entry, 3);
    assert.equal(peekWorldInfoSticky(history, entry), 3);
    noteWorldInfoSticky(history, entry, 2); // earlier window never pulls back
    assert.equal(peekWorldInfoSticky(history, entry), 3);
    noteWorldInfoSticky(history, entry, 7);
    assert.equal(peekWorldInfoSticky(history, entry), 7);
    // Guards: non-object history/entry and non-finite turns are no-ops.
    noteWorldInfoSticky(null, entry, 5);
    noteWorldInfoSticky(history, 'not-an-entry', 5);
    noteWorldInfoSticky(history, entry, Number.NaN);
    assert.equal(peekWorldInfoSticky(history, entry), 7);
    assert.equal(peekWorldInfoSticky([], entry), undefined);
    assert.equal(peekWorldInfoSticky(undefined, entry), undefined);
});

// --- sticky retention replay (across generations) ---------------------------

test('sticky replay: a triggered entry survives the scan window for the grace turns, then drops', () => {
    const history = [];
    const settings = makeSettings();
    const entry = stickyEntry();
    const control = controlEntry();
    const entries = [entry, control];

    // Turn 1: the user invokes the entry by key -> real trigger + sticky note.
    const g1 = runGeneration({ history, entries, settings, userText: '林默今天在吗？' });
    assert.ok(isIn(g1, entry), 'key hit triggers at turn 1');
    assert.ok(!isIn(g1, control));
    assert.equal(g1.triggeredEntries.get(entry).sticky, undefined);
    assert.equal(peekWorldInfoSticky(history, entry), 3);

    // Turns 2-3: key left the scan window, sticky keeps the entry in.
    const g2 = runGeneration({ history, entries, settings, userText: '随便聊聊天气。' });
    assert.ok(isIn(g2, entry), 'grace turn 1 of 2');
    assert.equal(g2.triggeredEntries.get(entry).sticky, true);
    const g3 = runGeneration({ history, entries, settings, userText: '再来聊聊天气。' });
    assert.ok(isIn(g3, entry), 'grace turn 2 of 2');
    assert.ok(!isIn(g3, control), 'the control never rides sticky');

    // Turn 4: the window expired.
    const g4 = runGeneration({ history, entries, settings, userText: '换个话题。' });
    assert.ok(!isIn(g4, entry), 'grace expired');
});

test('sticky replay: a fresh key hit refreshes the window; per-entry override wins', () => {
    const history = [];
    const settings = makeSettings();
    const entry = stickyEntry();
    // Independent trigger key: recursion must not resurrect this entry via
    // the other entries' shared content — the opt-out is about RETENTION,
    // not about hiding its key from the scan.
    const shortLived = { ...stickyEntry(), comment: '短粘性', keys: ['短命词'], stickyTurns: 0 };
    const longLived = { ...stickyEntry(), comment: '长粘性', stickyTurns: 4 };
    const entries = [entry, shortLived, longLived];

    const g1 = runGeneration({ history, entries, settings, userText: '林默，来杯咖啡。顺便说个短命词。' });
    assert.ok(isIn(g1, entry) && isIn(g1, shortLived) && isIn(g1, longLived));
    // untilTurn = 1 + override for the two explicit entries, 1 + default 2.
    // The 0-override entry is never noted at all (opt-out).
    assert.equal(peekWorldInfoSticky(history, entry), 3);
    assert.equal(peekWorldInfoSticky(history, shortLived), undefined);
    assert.equal(peekWorldInfoSticky(history, longLived), 5);

    // Turn 3 re-triggers by key: the default entry's window refreshes to 5.
    runGeneration({ history, entries, settings, userText: '（闲聊）' });
    const g3 = runGeneration({ history, entries, settings, userText: '林默还在吗？' });
    assert.ok(isIn(g3, entry), 'real trigger at turn 3');
    assert.equal(peekWorldInfoSticky(history, entry), 5, 'window refreshed to 3 + 2');

    // Turn 4: the 0-override entry is long gone (and its key never appears
    // in the others' content, so recursion cannot pull it back either), the
    // 4-override entry rides.
    const g4 = runGeneration({ history, entries, settings, userText: '（闲聊）' });
    assert.ok(!isIn(g4, shortLived), 'stickyTurns 0 opts out entirely');
    assert.ok(isIn(g4, longLived), 'stickyTurns 4 still within 1 + 4');
    assert.ok(isIn(g4, entry), 'refreshed default still within 3 + 2');
});

test('sticky replay: a swapped history array (chat switch) carries no sticky state', () => {
    const historyA = [];
    const settings = makeSettings();
    const entry = stickyEntry();
    runGeneration({ history: historyA, entries: [entry], settings, userText: '林默？' });
    assert.equal(peekWorldInfoSticky(historyA, entry), 3);
    // A fresh array = a different chat/branch: nothing to inherit.
    assert.equal(peekWorldInfoSticky([], entry), undefined);
    const historyB = [];
    const g = runGeneration({ history: historyB, entries: [entry], settings, userText: '（新会话闲聊）' });
    assert.ok(!isIn(g, entry), 'no cross-chat sticky leakage');
});

// --- recursive scanning -------------------------------------------------------

test('recursion: triggered content pulls chained entries, bounded by the depth setting', () => {
    const settings = makeSettings({ recursionDepth: 1 });
    const entryA = { comment: 'A', keys: ['触发甲'], content: '甲的设定，提到乙地。', position: 'global_note', order: 100 };
    const entryB = { comment: 'B', keys: ['乙地'], content: '乙地的设定，提到丙镇。', position: 'global_note', order: 100 };
    const entryC = { comment: 'C', keys: ['丙镇'], content: '丙镇的设定。', position: 'global_note', order: 100 };
    const stage = runGeneration({
        history: [],
        entries: [entryA, entryB, entryC],
        settings,
        userText: '我们去触发甲吧。'
    });
    assert.ok(isIn(stage, entryA), 'direct hit');
    assert.ok(isIn(stage, entryB), 'depth 1: A content mentions 乙地');
    assert.ok(!isIn(stage, entryC), 'depth 2 needs recursionDepth >= 2');
    assert.equal(stage.triggeredEntries.get(entryB).recursionDepth, 1);

    const stage2 = runGeneration({
        history: [],
        entries: [entryA, entryB, entryC],
        settings: makeSettings({ recursionDepth: 2 }),
        userText: '我们去触发甲吧。'
    });
    assert.ok(isIn(stage2, entryC), 'depth 2: B content mentions 丙镇');
});

test('recursion: mutual and self references terminate (anti-loop, each entry once)', () => {
    const settings = makeSettings({ recursionDepth: 4 });
    const entryA = { comment: 'A', keys: ['触发甲'], content: '甲的设定，说起触发乙。', position: 'global_note', order: 100 };
    const entryB = { comment: 'B', keys: ['触发乙'], content: '乙的设定，说起触发甲。', position: 'global_note', order: 100 };
    const selfRef = { comment: 'S', keys: ['自指词'], content: '自指词的设定里再次提到自指词。', position: 'global_note', order: 100 };
    const stage = runGeneration({
        history: [],
        entries: [entryA, entryB, selfRef],
        settings,
        userText: '触发甲，然后聊到自指词。'
    });
    assert.ok(isIn(stage, entryA) && isIn(stage, entryB) && isIn(stage, selfRef));
    // Termination is the assertion itself: a loop would hang or overflow.
    // Each entry's trigger data was written exactly once (no re-scoring).
    assert.equal(stage.triggeredEntries.get(entryA).matchedKeys.length, 1);
});

test('recursion + sticky: mutually referencing entries cannot keep each other alive', () => {
    const history = [];
    const entryA = { comment: 'A', keys: ['触发甲'], content: '甲的设定，说起触发乙。', position: 'global_note', order: 100 };
    const entryB = { comment: 'B', keys: ['触发乙'], content: '乙的设定，说起触发甲。', position: 'global_note', order: 100 };
    const entries = [entryA, entryB];
    const settings = () => makeSettings({ stickyTurns: 1 });

    runGeneration({ history, entries, settings: settings(), userText: '触发甲。' });
    const g2 = runGeneration({ history, entries, settings: settings(), userText: '（闲聊）' });
    assert.ok(isIn(g2, entryA), 'A rides its sticky window');
    assert.ok(isIn(g2, entryB), 'B is pulled by recursion from A content');
    const g3 = runGeneration({ history, entries, settings: settings(), userText: '（闲聊）' });
    assert.ok(!isIn(g3, entryA) && !isIn(g3, entryB), 'the pair dies with the expired window');
});

test('recursion: hits earn no sticky window (cascades expire) and depth 0 switches off', () => {
    const history = [];
    const entryA = { comment: 'A', keys: ['触发甲'], content: '甲的设定，提到乙地。', position: 'global_note', order: 100 };
    const entryB = { comment: 'B', keys: ['乙地'], content: '乙地的设定。', position: 'global_note', order: 100 };
    const entries = [entryA, entryB];

    // Off switch: depth 0 disables recursion entirely.
    const off = runGeneration({ history: [], entries, settings: makeSettings({ recursionDepth: 0 }), userText: '触发甲。' });
    assert.ok(isIn(off, entryA) && !isIn(off, entryB));

    // A recursion hit is second-hand relevance: it does not open a sticky
    // window, so the cascade dies with the direct hit that started it. Only
    // A (direct hit) earns a window; B flaps in per-generation while A's
    // content is around, then both are gone.
    const g1 = runGeneration({ history, entries, settings: makeSettings(), userText: '触发甲。' });
    assert.ok(isIn(g1, entryA) && isIn(g1, entryB));
    assert.equal(peekWorldInfoSticky(history, entryB), undefined, 'no sticky for recursion hits');
    assert.equal(peekWorldInfoSticky(history, entryA), 3, 'direct hits still earn windows');
});

// --- title trigger ------------------------------------------------------------

test('title: naming the entry title pulls it in even without matching keys', () => {
    const settings = makeSettings();
    const barista = {
        comment: '咖啡店店长 · 林默',
        keys: ['招牌咖啡'],
        content: '店长林默的设定。',
        position: 'global_note',
        order: 100
    };
    const stage = runGeneration({ history: [], entries: [barista], settings, userText: '林默今天上班吗？' });
    assert.ok(isIn(stage, barista), 'the title mention triggers the entry');
    assert.equal(stage.triggeredEntries.get(barista).titleMatched, true);
    assert.match(stage.getWorldInfoTriggerText(barista, new Map()), /^标题:咖啡店店长 · 林默/);

    const miss = runGeneration({ history: [], entries: [barista], settings, userText: '聊聊天气吧。' });
    assert.ok(!isIn(miss, barista), 'no keys, no title in text, no trigger');
});

test('title: keyless entries trigger purely on the title; regex entries keep title matching plain', () => {
    const settings = makeSettings();
    const keyless = { comment: '城西旧车票亭', keys: [], content: '一个卖旧车票的小亭子。', position: 'global_note', order: 100 };
    const regexEntry = {
        comment: '菜单 (本周)',
        keys: ['早餐|晨间套餐'],
        useRegex: true,
        content: '本店菜单。',
        position: 'global_note',
        order: 100
    };
    const stage = runGeneration({
        history: [],
        entries: [keyless, regexEntry],
        settings,
        userText: '听说城西旧车票亭要拆了，晨间套餐也停了。'
    });
    assert.ok(isIn(stage, keyless), 'title-only entry triggers');
    assert.ok(isIn(stage, regexEntry), 'regex key still matches');
    assert.equal(stage.triggeredEntries.get(regexEntry).titleMatched, false, 'the title never compiles as a regex');
});

test('title: recursion scans titles too (a cross-reference by title pulls the entry)', () => {
    const settings = makeSettings({ recursionDepth: 1 });
    const entryA = { comment: '日记残页', keys: ['触发甲'], content: '甲的日记里反复出现「咖啡店店长 · 林默」这个名字。', position: 'global_note', order: 100 };
    const barista = { comment: '咖啡店店长 · 林默', keys: ['不存在的键'], content: '店长的设定。', position: 'global_note', order: 100 };
    const stage = runGeneration({ history: [], entries: [entryA, barista], settings, userText: '触发甲。' });
    assert.ok(isIn(stage, entryA), 'direct hit');
    assert.ok(isIn(stage, barista), 'A content names the barista by title -> pulled by recursion');
    assert.equal(stage.triggeredEntries.get(barista).recursionDepth, 1);
});

// --- wiring contracts (text assertions) --------------------------------------

test('contract: the scan stage consumes sticky history and resolves per-entry overrides', async () => {
    const scan = await readFile(new URL('../src/composables/send-pipeline/world-info-scan.mjs', import.meta.url), 'utf8');
    assert.match(scan, /import \{[^}]*\} from '[^']*world-info-sticky\.mjs'/);
    assert.match(scan, /stickyHistory/);
    assert.match(scan, /entry\.stickyTurns \?\? worldInfoSettings\.stickyTurns/);
    assert.match(scan, /sticky: true/);
    assert.match(scan, /粘性保留/);
});

test('contract: the sender passes the raw history array as the sticky key', async () => {
    const sender = await readFile(new URL('../src/composables/useMessageSender.mjs', import.meta.url), 'utf8');
    assert.match(sender, /stickyHistory: chatHistory\.value/);
});

test('contract: settings default, entry normalize whitelist and panel UI ship the sticky field', async () => {
    const defaults = await readFile(new URL('../src/composables/useWorldInfo.mjs', import.meta.url), 'utf8');
    assert.match(defaults, /stickyTurns: 2/);
    const normalize = await readFile(new URL('../src/modules/world-info-normalize.mjs', import.meta.url), 'utf8');
    assert.match(normalize, /stickyTurns: toNumber\(getValue\(\['sticky_turns', 'stickyTurns'\], null\), null\)/);
    const panel = await readFile(new URL('../src/components/views/WorldInfoPanel.vue', import.meta.url), 'utf8');
    const stickyLabels = panel.match(/粘性保留轮数/g) || [];
    assert.ok(stickyLabels.length >= 2, 'settings slider + per-entry editor field both present');
    assert.match(panel, /worldInfoSettings\.stickyTurns/);
    assert.match(panel, /editingWorldInfo\.data\.stickyTurns/);
});

test('contract: sticky constants exist with the documented defaults', async () => {
    const mod = await readFile(new URL('../src/modules/world-info-sticky.mjs', import.meta.url), 'utf8');
    assert.match(mod, /export const WI_STICKY_DEFAULT_TURNS = 2/);
    assert.match(mod, /export const WI_STICKY_MAX_TURNS = 20/);
    assert.equal(WI_STICKY_DEFAULT_TURNS, 2);
    assert.equal(WI_STICKY_MAX_TURNS, 20);
});

test('contract: recursion defaults, depth cap and the settings slider', async () => {
    const scan = await readFile(new URL('../src/composables/send-pipeline/world-info-scan.mjs', import.meta.url), 'utf8');
    assert.match(scan, /export const WI_RECURSION_DEFAULT_DEPTH = 1/);
    assert.match(scan, /export const WI_RECURSION_MAX_DEPTH = 4/);
    assert.match(scan, /worldInfoSettings\.recursionDepth/);
    const defaults = await readFile(new URL('../src/composables/useWorldInfo.mjs', import.meta.url), 'utf8');
    assert.match(defaults, /recursionDepth: 1/);
    const panel = await readFile(new URL('../src/components/views/WorldInfoPanel.vue', import.meta.url), 'utf8');
    assert.match(panel, /worldInfoSettings\.recursionDepth/);
    assert.match(panel, /递归扫描深度/);
    assert.equal(WI_RECURSION_DEFAULT_DEPTH, 1);
    assert.equal(WI_RECURSION_MAX_DEPTH, 4);
});

test('contract: title trigger ships in the scan (plain-substring, keyless entries included)', async () => {
    const scan = await readFile(new URL('../src/composables/send-pipeline/world-info-scan.mjs', import.meta.url), 'utf8');
    assert.match(scan, /let titleMatched = false;/);
    assert.match(scan, /worldInfoScanCache\.lower\(text\)\.includes\(worldInfoScanCache\.lower\(segment\)\)/);
    assert.match(scan, /!hasKeys && !hasTitle/);
    assert.match(scan, /titleSegments\(entry\.comment\)\.forEach/);
    assert.match(scan, /标题:/);
    assert.doesNotMatch(scan, /worldInfoKeyMatchesText\(entry, titleKey/);
});

test('contract: the settings loader restores all four persisted WI knobs', async () => {
    const loader = await readFile(new URL('../src/composables/useDataLoader.mjs', import.meta.url), 'utf8');
    assert.match(loader, /\['scanDepth', 'maxDepth', 'stickyTurns', 'recursionDepth'\]\.forEach/);
    // The save side persists the whole reactive object; the restore list must
    // never lag behind the settings the panel can change (on-device finding
    // 2026-12-16: stickyTurns/recursionDepth were missing and user values
    // were silently reset to defaults on every boot).
    const panel = await readFile(new URL('../src/components/views/WorldInfoPanel.vue', import.meta.url), 'utf8');
    for (const key of ['scanDepth', 'maxDepth', 'stickyTurns', 'recursionDepth']) {
        assert.match(panel, new RegExp(`worldInfoSettings\\.${key}`));
    }
});
