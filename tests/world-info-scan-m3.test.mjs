// M3 world info steward contracts: sticky retention replayed across
// generations on the REAL scan stage, the sticky store's unit behavior, and
// the wiring contracts for the fields/settings added with the steward
// milestones. Recursion / anti-loop / title-trigger groups extend this file
// in their own commits (plan §M3 exit: four replay groups).

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
    buildWorldInfoScan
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
    const shortLived = { ...stickyEntry(), comment: '短粘性', stickyTurns: 0 };
    const longLived = { ...stickyEntry(), comment: '长粘性', stickyTurns: 4 };
    const entries = [entry, shortLived, longLived];

    const g1 = runGeneration({ history, entries, settings, userText: '林默，来杯咖啡。' });
    assert.ok(isIn(g1, entry) && isIn(g1, shortLived) && isIn(g1, longLived));
    // untilTurn = 1 + override for the explicit entries, 1 + default 2.
    // The 0-override entry is never noted at all (opt-out).
    assert.equal(peekWorldInfoSticky(history, entry), 3);
    assert.equal(peekWorldInfoSticky(history, shortLived), undefined);
    assert.equal(peekWorldInfoSticky(history, longLived), 5);

    // Turn 3 re-triggers by key: the default entry's window refreshes to 5.
    runGeneration({ history, entries, settings, userText: '（闲聊）' });
    const g3 = runGeneration({ history, entries, settings, userText: '林默还在吗？' });
    assert.ok(isIn(g3, entry), 'real trigger at turn 3');
    assert.equal(peekWorldInfoSticky(history, entry), 5, 'window refreshed to 3 + 2');

    // Turn 4: the 0-override entry is long gone, the 4-override entry rides.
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
    const app = await readFile(new URL('../src/modules/app.mjs', import.meta.url), 'utf8');
    assert.match(app, /stickyTurns: toNumber\(getValue\(\['sticky_turns', 'stickyTurns'\], null\), null\)/);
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
