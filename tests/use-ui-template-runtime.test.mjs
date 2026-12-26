// Behavior tests for useUiTemplateRuntime (arch slimming C8).
// The composable owns the per-turn UI template runtime ledger: state at a
// turn, log rebuild, turn pruning, the clear-chat reset, the per-character /
// per-branch runtime store and the swipe turn-segment extract/swap.
// Fixtures reuse useUiTemplateState for the library domain (the same wiring
// app.mjs uses) and stub the chat-side helpers.
import assert from 'node:assert/strict';
import test from 'node:test';
import { computed, reactive, ref } from 'vue';
import { useUiTemplateState } from '../src/composables/useUiTemplateState.mjs';
import { useUiTemplateRuntime } from '../src/composables/useUiTemplateRuntime.mjs';

const makeFixture = ({ uuid = 'char-1', branch = 'main', chat = null } = {}) => {
    const calls = { mark: [], abort: [] };
    const character = { uuid, name: '测试卡', uiTemplates: [] };
    const currentCharacter = ref(character);
    const libraryState = useUiTemplateState({
        currentCharacter,
        showUiTemplateEditor: ref(false),
        saveData() {},
        showToast() {},
        confirmAction() {}
    });
    libraryState.globalUiTemplates.value = [
        { id: 'g1', name: '全局卡', scope: 'global', placement: 'top', variableState: { gold: '12' }, initialVariableState: { gold: '12' }, changeLog: [] }
    ];
    const chatHistory = ref(chat || [
        { id: 'm1', role: 'assistant', content: '第一轮', uiTemplateBlocks: { top: ['<div/>'], updatedAt: 1 } },
        { id: 'm2', role: 'assistant', content: '第二轮', uiTemplateBlocks: { top: ['<div/>'], updatedAt: 2 } }
    ]);
    const runtime = useUiTemplateRuntime({
        currentCharacter,
        library: {
            activeUiTemplates: libraryState.activeUiTemplates,
            currentUiTemplates: libraryState.currentUiTemplates,
            ensureGlobalUiTemplates: libraryState.ensureGlobalUiTemplates,
            renderUiTemplateHtml: libraryState.renderUiTemplateHtml
        },
        chatHistory,
        getStoryBranchScopeId: (characterId, branchId) => (!branchId || branchId === 'main' ? String(characterId) : `${characterId}__branch__${branchId}`),
        activeStoryBranchId: ref(branch),
        pipeline: {
            status: reactive({ state: 'running', message: '分析中', time: 0, remaining: 1, targetMessageId: 'm2' }),
            mark: (...args) => calls.mark.push(args),
            abort: (...args) => calls.abort.push(args)
        },
        buildConversationTurnSnapshot: () => ({ turns: [{ turn: 1, sourceIndexes: [0] }, { turn: 2, sourceIndexes: [1] }] }),
        getLastAssistantMessage: () => [...chatHistory.value].reverse().find((m) => m.role === 'assistant'),
        cloneForStorage: (value) => JSON.parse(JSON.stringify(value))
    });
    return { runtime, libraryState, character, chatHistory, calls, currentCharacter };
};
const log = (turn, key, from, to, time = 0) => ({ id: `log-${turn}-${key}`, time, source: 'ai', model: 'm', turn, changes: { [key]: { from, to } }, reason: '' });

test('the composable exposes the runtime actions', () => {
    const { runtime } = makeFixture();
    for (const key of ['attachUiTemplateBlocksToLastAssistant', 'buildUiTemplateStateAtTurn', 'saveGlobalUiTemplateRuntimeForCharacter',
        'loadGlobalUiTemplateRuntimeForCharacter', 'resetUiTemplateRuntimeState', 'pruneUiTemplateChangesFromTurn',
        'extractUiTemplateTurnSegment', 'swapUiTemplateTurn', 'copyUiTemplateRuntimeForBranch']) {
        assert.equal(typeof runtime[key], 'function', `missing export: ${key}`);
    }
});

test('attachUiTemplateBlocksToLastAssistant labels panels by placement and targets the last assistant', () => {
    const { runtime, libraryState, chatHistory } = makeFixture();
    libraryState.globalUiTemplates.value[0].placement = 'top';
    libraryState.globalUiTemplates.value[0].htmlTemplate = '<div>G {{gold}}</div>';
    libraryState.globalUiTemplates.value.push({ id: 'c1', name: '底部卡', scope: 'character', placement: 'bottom', variableState: { hp: '1' }, initialVariableState: { hp: '1' }, changeLog: [], htmlTemplate: '<div>{{hp}}</div>', enabled: true });
    libraryState.ensureCurrentUiTemplates();
    const inserted = runtime.attachUiTemplateBlocksToLastAssistant();
    const last = chatHistory.value[chatHistory.value.length - 1];
    assert.equal(inserted, true);
    assert.equal(last.uiTemplateBlocks.topNames.join(','), '全局卡');
    assert.ok(last.uiTemplateBlocks.top[0].includes('12'), 'the top panel renders the current variables');
    assert.equal(last.uiTemplateBlocks.bottomNames.join(','), '底部卡');
    assert.ok(typeof last.uiTemplateBlocks.updatedAt === 'number');
    // a messageId targets that message, excludes keep their panels off
    const first = runtime.attachUiTemplateBlocksToLastAssistant({ targetMessageId: 'm1', excludeTemplateIds: new Set(['g1']) });
    assert.equal(first, true);
    assert.deepEqual(chatHistory.value[0].uiTemplateBlocks.topNames, []);
    assert.equal(chatHistory.value[0].uiTemplateBlocks.bottomNames.join(','), '底部卡');
    // no assistant messages: nothing to attach
    const empty = makeFixture({ chat: [{ id: 'u1', role: 'user', content: 'hi' }] });
    assert.equal(empty.runtime.attachUiTemplateBlocksToLastAssistant(), false);
    // a matching id on a NON-assistant message is not a target
    const userHit = makeFixture({ chat: [{ id: 'm9', role: 'user', content: 'not a reply' }] });
    assert.equal(userHit.runtime.attachUiTemplateBlocksToLastAssistant({ targetMessageId: 'm9' }), false);
    assert.equal(userHit.chatHistory.value[0].uiTemplateBlocks, undefined);
    // exactly one panel still counts as an attach — top-only included
    const single = makeFixture();
    single.libraryState.globalUiTemplates.value[0].htmlTemplate = '<div>G {{gold}}</div>';
    single.libraryState.globalUiTemplates.value[0].placement = 'bottom';
    assert.equal(single.runtime.attachUiTemplateBlocksToLastAssistant(), true, 'a lone bottom panel counts');
    assert.equal(single.chatHistory.value[1].uiTemplateBlocks.top.length, 0);
    assert.equal(single.chatHistory.value[1].uiTemplateBlocks.bottom.length, 1);
    const topOnly = makeFixture();
    topOnly.libraryState.globalUiTemplates.value[0].htmlTemplate = '<div>G {{gold}}</div>';
    topOnly.libraryState.globalUiTemplates.value[0].placement = 'top';
    assert.equal(topOnly.runtime.attachUiTemplateBlocksToLastAssistant(), true, 'a lone top panel counts');
    assert.equal(topOnly.chatHistory.value[1].uiTemplateBlocks.top.length, 1);
    assert.equal(topOnly.chatHistory.value[1].uiTemplateBlocks.bottom.length, 0);
});

test('buildUiTemplateStateAtTurn replays logs up to the turn in turn+time order', () => {
    const { runtime } = makeFixture();
    const template = {
        initialVariableState: { hp: '10' },
        changeLog: [
            log(2, 'hp', '10', '30', 200),
            log(1, 'hp', '10', '20', 100),
            log(3, 'hp', '30', '99', 300)
        ]
    };
    assert.deepEqual(runtime.buildUiTemplateStateAtTurn(template, 2), { hp: '30' }, 'turns 1 and 2 replay in order, turn 3 stays out');
    assert.deepEqual(runtime.buildUiTemplateStateAtTurn(template, 0), { hp: '10' }, 'no logs: the initial state');
    const broken = { initialVariableState: { a: 1 }, changeLog: [{ turn: 1, changes: { a: { from: 1 } } }] };
    assert.deepEqual(runtime.buildUiTemplateStateAtTurn(broken, 5), { a: 1 }, 'a change without "to" is skipped');
    // a turnless log is treated as turn 0 and replays at turn 0
    const turnless = { initialVariableState: { hp: '10' }, changeLog: [{ changes: { hp: { from: '10', to: '5' } } }] };
    assert.deepEqual(runtime.buildUiTemplateStateAtTurn(turnless, 0), { hp: '5' }, 'missing turn counts as turn 0');
    // same-turn logs replay in time order even when stored out of order
    const unordered = {
        initialVariableState: { hp: '10' },
        changeLog: [log(1, 'hp', '10', 'late', 200), log(1, 'hp', '10', 'early', 50)]
    };
    assert.deepEqual(runtime.buildUiTemplateStateAtTurn(unordered, 1), { hp: 'late' }, 'the later change wins within a turn');
    // an explicit turn 0 sorts before a turnless log regardless of time
    const mixedTurn = {
        initialVariableState: { hp: '10' },
        changeLog: [{ turn: 0, time: 200, changes: { hp: { from: '10', to: 'zero' } } }, { time: 100, changes: { hp: { from: '10', to: 'missing' } } }]
    };
    assert.deepEqual(runtime.buildUiTemplateStateAtTurn(mixedTurn, 5), { hp: 'zero' }, 'explicit turn 0 applies after the turnless log');
    // at turn 0 both logs sit inside the line and replay in time order
    assert.deepEqual(runtime.buildUiTemplateStateAtTurn(mixedTurn, 0), { hp: 'zero' }, 'turn 0 keeps both logs (time decides within)');
});

test('pruneUiTemplateChangesFromTurn strips logs, rebuilds state, drops blocks and aborts a vanished target', () => {
    const { runtime, libraryState, chatHistory, calls } = makeFixture();
    const template = libraryState.globalUiTemplates.value[0];
    template.changeLog = [log(1, 'gold', '12', '20', 100), log(2, 'gold', '20', '30', 200)];
    template.variableState = { gold: '30' };
    const result = runtime.pruneUiTemplateChangesFromTurn(2);
    assert.deepEqual(result, { logs: 1, blocks: 1 });
    assert.deepEqual(template.changeLog.map((l) => l.turn), [1]);
    assert.deepEqual(template.variableState, { gold: '20' }, 'the state rebuilt from the remaining logs');
    assert.equal(chatHistory.value[1].uiTemplateBlocks, undefined, 'the turn-2 block is gone');
    assert.ok(chatHistory.value[0].uiTemplateBlocks, 'the turn-1 block stays');
    assert.deepEqual(calls.abort, [], 'the status target m2 still exists: no abort');
    // now let the status point at a message that is gone
    libraryState.ensureGlobalUiTemplates()[0].changeLog = [log(1, 'gold', '12', '20', 100)];
    calls.abort.length = 0;
    chatHistory.value.splice(1, 1);
    const second = runtime.pruneUiTemplateChangesFromTurn(2);
    assert.deepEqual(second, { logs: 0, blocks: 0 });
    assert.deepEqual(calls.abort, [['m2']], 'the vanished status target is aborted');
    assert.deepEqual(runtime.pruneUiTemplateChangesFromTurn(0), { logs: 0, blocks: 0 }, 'invalid turns are a no-op');
    // turn 1 itself is prunable
    const prunable = makeFixture();
    prunable.libraryState.globalUiTemplates.value[0].changeLog = [log(1, 'gold', '12', '20', 100)];
    const atOne = prunable.runtime.pruneUiTemplateChangesFromTurn(1);
    assert.deepEqual(atOne, { logs: 1, blocks: 2 }, 'turn 1 is inside the pruned range (both fixture blocks sit at turns >= 1)');
    // a turnless log counts as turn 0 and survives a prune at turn 1
    const turnless = makeFixture();
    turnless.libraryState.globalUiTemplates.value[0].changeLog = [{ changes: { gold: { from: '12', to: '20' } } }];
    const keepTurnless = turnless.runtime.pruneUiTemplateChangesFromTurn(1);
    assert.deepEqual(keepTurnless, { logs: 0, blocks: 2 }, 'the turnless log is below the prune line (blocks still strip at turns >= 1)');
    assert.equal(turnless.libraryState.globalUiTemplates.value[0].changeLog.length, 1);
});

test('resetUiTemplateRuntimeState restores initials, clears logs and blocks, and marks idle', () => {
    const { runtime, libraryState, chatHistory, calls, currentCharacter } = makeFixture({ uuid: 'reset-1' });
    const template = libraryState.globalUiTemplates.value[0];
    template.variableState = { gold: '99' };
    template.changeLog = [log(1, 'gold', '12', '99', 100)];
    chatHistory.value[0].uiTemplateBlocks = { top: ['x'] };
    runtime.resetUiTemplateRuntimeState();
    assert.deepEqual(template.variableState, { gold: '12' }, 'back to the initial state');
    assert.deepEqual(template.changeLog, []);
    assert.equal(chatHistory.value[0].uiTemplateBlocks, undefined);
    assert.deepEqual(calls.abort, [[]]);
    assert.deepEqual(calls.mark, [['idle', '待命']]);
    const global = template;
    const saved = global.runtimeByCharacter['reset-1'];
    assert.deepEqual(saved.variableState, { gold: '12' }, 'the reset runtime is saved for the character');
    assert.equal(currentCharacter.value.uuid, 'reset-1');
});

test('the runtime key follows the branch scope; characters without uuid store nothing', () => {
    const { runtime, libraryState } = makeFixture({ uuid: 'key-1', branch: 'b1' });
    const template = libraryState.globalUiTemplates.value[0];
    template.variableState = { gold: '55' };
    runtime.saveGlobalUiTemplateRuntimeForCharacter();
    assert.deepEqual(Object.keys(template.runtimeByCharacter), ['key-1__branch__b1']);
    // uuid-less characters cannot persist a key
    const empty = makeFixture({ uuid: '' });
    empty.libraryState.globalUiTemplates.value[0].variableState = { gold: 'x' };
    empty.runtime.saveGlobalUiTemplateRuntimeForCharacter();
    assert.equal(empty.libraryState.globalUiTemplates.value[0].runtimeByCharacter, undefined);
});

test('saveGlobalUiTemplateRuntimeForCharacter stores deep copies under the scope key', () => {
    const { runtime, libraryState } = makeFixture({ uuid: 'save-1' });
    const template = libraryState.globalUiTemplates.value[0];
    template.variableState = { gold: '30' };
    template.changeLog = [log(1, 'gold', '12', '30', 100)];
    runtime.saveGlobalUiTemplateRuntimeForCharacter();
    const saved = template.runtimeByCharacter['save-1'];
    assert.deepEqual(saved.variableState, { gold: '30' });
    assert.equal(saved.changeLog.length, 1);
    // mutating the live template afterwards must not leak into the snapshot
    template.variableState.gold = '999';
    template.changeLog.push(log(2, 'gold', '30', '999', 200));
    assert.deepEqual(saved.variableState, { gold: '30' });
    assert.equal(saved.changeLog.length, 1);
    // a pre-existing (broken) runtime holder is reset, not reused
    template.runtimeByCharacter = null;
    runtime.saveGlobalUiTemplateRuntimeForCharacter();
    assert.deepEqual(template.runtimeByCharacter['save-1'].variableState, { gold: '999' });
    // a live variableState wins over the initial state
    template.variableState = { gold: '30' };
    runtime.saveGlobalUiTemplateRuntimeForCharacter();
    assert.deepEqual(template.runtimeByCharacter['save-1'].variableState, { gold: '30' }, 'the live state is saved, not the initial');
    // a null live state falls through to the initial state
    template.variableState = null;
    runtime.saveGlobalUiTemplateRuntimeForCharacter();
    assert.deepEqual(template.runtimeByCharacter['save-1'].variableState, { gold: '12' }, 'null state falls back to the initial');
    // saving for a second scope keeps the first scope's snapshot
    template.variableState = { gold: '30' };
    runtime.saveGlobalUiTemplateRuntimeForCharacter({ uuid: 'save-2' });
    assert.ok(template.runtimeByCharacter['save-1'], 'the first snapshot survives');
    assert.ok(template.runtimeByCharacter['save-2'], 'the second snapshot lands');
});

test('loadGlobalUiTemplateRuntimeForCharacter restores the snapshot or the initial state', () => {
    const { runtime, libraryState, calls } = makeFixture({ uuid: 'load-1' });
    const template = libraryState.globalUiTemplates.value[0];
    template.runtimeByCharacter = { 'load-1': { variableState: { gold: '77' }, changeLog: [log(1, 'gold', '12', '77', 100)] } };
    runtime.loadGlobalUiTemplateRuntimeForCharacter();
    assert.deepEqual(template.variableState, { gold: '77' });
    assert.equal(template.changeLog.length, 1);
    assert.deepEqual(calls.mark, [['idle', '待命']]);
    // a different scope with no snapshot: back to the initial state
    calls.mark.length = 0;
    runtime.loadGlobalUiTemplateRuntimeForCharacter({ uuid: 'other' });
    assert.deepEqual(template.variableState, { gold: '12' });
    assert.deepEqual(template.changeLog, []);
    assert.deepEqual(calls.mark, [['idle', '待命']]);
    // a template with no runtime store at all loads the initial state without crashing
    const fresh = makeFixture({ uuid: 'load-2' });
    const freshTemplate = fresh.libraryState.globalUiTemplates.value[0];
    freshTemplate.variableState = { gold: 'dirty' };
    fresh.runtime.loadGlobalUiTemplateRuntimeForCharacter();
    assert.deepEqual(freshTemplate.variableState, { gold: '12' }, 'no store: the initial state wins');
});

test('extractUiTemplateTurnSegment copies logs at or after the turn with template tags', () => {
    const { runtime, libraryState } = makeFixture();
    const template = libraryState.globalUiTemplates.value[0];
    template.changeLog = [log(1, 'gold', '12', '20', 100), log(2, 'gold', '20', '30', 200)];
    const segment = runtime.extractUiTemplateTurnSegment(2);
    assert.equal(segment.length, 1);
    assert.equal(segment[0].templateId, 'g1');
    assert.deepEqual(segment[0].changes, { gold: { from: '20', to: '30' } });
    segment[0].changes.gold.to = 'MUTATED';
    assert.equal(template.changeLog[1].changes.gold.to, '30', 'the segment is a deep copy');
    assert.deepEqual(runtime.extractUiTemplateTurnSegment(0), []);
    assert.deepEqual(runtime.extractUiTemplateTurnSegment('x'), []);
    // turn 1 is a valid extraction line
    const atOne = runtime.extractUiTemplateTurnSegment(1);
    assert.deepEqual(atOne.map((l) => l.changes.gold.to), ['20', '30'], 'both logs sit at or after turn 1');
    // a turnless log counts as turn 0 and stays out of a turn-1 extraction
    template.changeLog.push({ changes: { gold: { from: '30', to: 'unturned' } } });
    assert.equal(runtime.extractUiTemplateTurnSegment(1).length, 2, 'the turnless log is below the extraction line');
});

test('swapUiTemplateTurn replaces the tail with the segment and rebuilds the states', () => {
    const { runtime, libraryState } = makeFixture();
    const template = libraryState.globalUiTemplates.value[0];
    template.initialVariableState = { gold: '12' };
    template.changeLog = [log(1, 'gold', '12', '20', 100), log(2, 'gold', '20', '30', 200)];
    template.variableState = { gold: '30' };
    const next = [log(2, 'gold', '20', '88', 500)];
    next[0].templateId = 'g1';
    runtime.swapUiTemplateTurn(next);
    assert.deepEqual(template.changeLog.map((l) => l.changes.gold.to), ['20', '88']);
    assert.deepEqual(template.variableState, { gold: '88' }, 'the state rebuilt from the swapped logs');
    // no captured segment + fallback turn: the tail is stripped instead
    runtime.swapUiTemplateTurn([], 2);
    assert.deepEqual(template.changeLog.map((l) => l.turn), [1]);
    assert.deepEqual(template.variableState, { gold: '20' });
    // neither segment nor fallback: everything stays
    runtime.swapUiTemplateTurn(null, null);
    assert.deepEqual(template.changeLog.map((l) => l.turn), [1]);
    // a turnless entry claims boundary 0: even turn-0 live logs are replaced
    const fresh = makeFixture();
    const freshTemplate = fresh.libraryState.globalUiTemplates.value[0];
    freshTemplate.initialVariableState = { gold: '12' };
    freshTemplate.changeLog = [{ turn: 0, time: 50, changes: { gold: { from: '12', to: 'zero' } } }];
    freshTemplate.variableState = { gold: 'zero' };
    const unturned = [{ time: 10, changes: { gold: { from: '12', to: 'new' } }, templateId: 'g1' }];
    fresh.runtime.swapUiTemplateTurn(unturned);
    assert.deepEqual(freshTemplate.changeLog.map((l) => l.changes.gold.to), ['new'], 'the live turn-0 tail is stripped by the turnless entry');
    assert.deepEqual(freshTemplate.variableState, { gold: 'new' });
});

test('copyUiTemplateRuntimeForBranch prefers the parent snapshot and trims to the fork turn', () => {
    const { runtime, libraryState } = makeFixture({ uuid: 'copy-1' });
    const template = libraryState.globalUiTemplates.value[0];
    template.initialVariableState = { gold: '12' };
    template.runtimeByCharacter = {
        'copy-1': {
            variableState: { gold: '30' },
            changeLog: [log(1, 'gold', '12', '20', 100), log(2, 'gold', '20', '30', 200)]
        }
    };
    runtime.copyUiTemplateRuntimeForBranch('copy-1', 'copy-1__branch__b1', 1);
    const branch = template.runtimeByCharacter['copy-1__branch__b1'];
    assert.deepEqual(branch.variableState, { gold: '20' }, 'the branch state rebuilt at the fork turn');
    assert.deepEqual(branch.changeLog.map((l) => l.turn), [1], 'the branch log keeps only the forked turns');
    // without a fork turn the parent snapshot is cloned as a whole
    runtime.copyUiTemplateRuntimeForBranch('copy-1', 'copy-1__branch__b2');
    assert.deepEqual(template.runtimeByCharacter['copy-1__branch__b2'].variableState, { gold: '30' });
    assert.equal(template.runtimeByCharacter['copy-1__branch__b2'].changeLog.length, 2);
    // no parent snapshot: the live state seeds the branch
    delete template.runtimeByCharacter['copy-1'];
    template.variableState = { gold: 'live' };
    runtime.copyUiTemplateRuntimeForBranch('copy-1', 'copy-1__branch__b3');
    assert.deepEqual(template.runtimeByCharacter['copy-1__branch__b3'].variableState, { gold: 'live' });
    // a null runtime holder is reset instead of crashing
    template.runtimeByCharacter = null;
    runtime.copyUiTemplateRuntimeForBranch('copy-1', 'copy-1__branch__b4');
    assert.deepEqual(template.runtimeByCharacter['copy-1__branch__b4'].variableState, { gold: 'live' });
    // a null live state seeds the branch from the initial state
    template.runtimeByCharacter = null;
    template.variableState = null;
    runtime.copyUiTemplateRuntimeForBranch('copy-1', 'copy-1__branch__b6');
    assert.deepEqual(template.runtimeByCharacter['copy-1__branch__b6'].variableState, { gold: '12' }, 'null state seeds from the initial');
    // forkTurn 0 keeps only the turnless (turn 0) logs
    template.runtimeByCharacter = { 'copy-1': { variableState: { gold: '30' }, changeLog: [{ changes: { gold: { from: '12', to: 'unturned' } } }, log(2, 'gold', '20', '30', 200)] } };
    runtime.copyUiTemplateRuntimeForBranch('copy-1', 'copy-1__branch__b5', 0);
    assert.deepEqual(template.runtimeByCharacter['copy-1__branch__b5'].changeLog.map((l) => l.changes.gold.to), ['unturned'], 'forkTurn 0 keeps only the turnless logs');
});
