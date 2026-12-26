// Behavior tests for useUiTemplateMainModelUpdates (arch slimming C9).
// The composable owns the main-model update chain: the <ui_template_updates>
// tag constants, the block stripper, the update instruction builder, the
// sub-model context-injection system prompt and the applier that lands the
// model's updates on the templates and the assistant message.
// Fixtures mirror the app wiring: settings is a plain object, the template
// library and chat history are refs, and the runtime/pipeline partners are
// recording stubs (the engine's real parse/normalize/apply run underneath).
import assert from 'node:assert/strict';
import test from 'node:test';
import { ref } from 'vue';
import { useUiTemplateMainModelUpdates } from '../src/composables/useUiTemplateMainModelUpdates.mjs';

const makeDeps = ({ settings = {}, templates = [], history = [], latestTurn = null, stateAtTurn = null } = {}) => {
    const calls = {
        attach: [],
        saveGlobal: 0,
        saveData: [],
        marks: [],
        fails: [],
        turns: [],
        states: []
    };
    const deps = {
        settings: { uiTemplateEnabled: true, uiTemplateMainModelAnalysis: true, uiTemplateInjectContext: true, model: 'test-model', ...settings },
        library: { activeUiTemplates: ref(templates) },
        chatHistory: ref(history),
        getAssistantTurnAtIndex: (index) => {
            calls.turns.push(index);
            return 3;
        },
        runtime: {
            attachUiTemplateBlocksToLastAssistant: (arg) => { calls.attach.push(arg); return true; },
            buildUiTemplateStateAtTurn: (template, turn) => {
                calls.states.push({ templateId: template.id, turn });
                return stateAtTurn === null ? {} : stateAtTurn;
            },
            saveGlobalUiTemplateRuntimeForCharacter: () => { calls.saveGlobal += 1; }
        },
        pipeline: {
            mark: (status, message, count, messageId) => { calls.marks.push([status, message, count, messageId]); },
            fail: (message, messageId) => { calls.fails.push([message, messageId]); }
        },
        getLatestCompleteConversationTurn: () => latestTurn,
        saveData: (arg) => { calls.saveData.push(arg); }
    };
    return { deps, calls };
};

const template = (overrides = {}) => ({
    id: 't1',
    name: '状态栏',
    placement: 'bottom',
    enabled: true,
    variableState: { hp: 10, mp: 20 },
    initialVariableState: { hp: 10, mp: 20 },
    ...overrides
});

const block = (inner) => `<ui_template_updates>${inner}</ui_template_updates>`;

test('the composable exposes the four main-model chain products', () => {
    const { deps } = makeDeps();
    const ui = useUiTemplateMainModelUpdates(deps);
    for (const key of ['stripUiTemplateUpdateBlock', 'buildMainModelUiTemplateUpdatePrompt', 'applyMainModelUiTemplateUpdates', 'buildUiTemplateContextSystemPrompt']) {
        assert.ok(ui[key] !== undefined, `missing export: ${key}`);
    }
});

test('stripUiTemplateUpdateBlock removes closed and truncated blocks and trims the tail', () => {
    const { deps } = makeDeps();
    const { stripUiTemplateUpdateBlock } = useUiTemplateMainModelUpdates(deps);
    assert.equal(stripUiTemplateUpdateBlock(`正文\n${block('{"updates":[]}')}\n\n`), '正文');
    // an unclosed block (truncated stream tail) is stripped too
    assert.equal(stripUiTemplateUpdateBlock('正文\n<ui_template_updates>{"updates":['), '正文');
    // a plain message passes through untouched
    assert.equal(stripUiTemplateUpdateBlock('正文只有一段'), '正文只有一段');
});

test('buildMainModelUiTemplateUpdatePrompt returns empty unless enabled with templates', () => {
    const off = makeDeps({ templates: [template()], settings: { uiTemplateEnabled: false } });
    assert.equal(useUiTemplateMainModelUpdates(off.deps).buildMainModelUiTemplateUpdatePrompt(), '');
    const noSub = makeDeps({ templates: [template()], settings: { uiTemplateMainModelAnalysis: false } });
    assert.equal(useUiTemplateMainModelUpdates(noSub.deps).buildMainModelUiTemplateUpdatePrompt(), '');
    const noTemplates = makeDeps({ templates: [] });
    assert.equal(useUiTemplateMainModelUpdates(noTemplates.deps).buildMainModelUiTemplateUpdatePrompt(), '');
});

test('buildMainModelUiTemplateUpdatePrompt embeds the tags and the template payload', () => {
    const { deps } = makeDeps({ templates: [template()] });
    const ui = useUiTemplateMainModelUpdates(deps);
    const prompt = ui.buildMainModelUiTemplateUpdatePrompt();
    assert.ok(prompt.startsWith('[UI模板变量更新]\n'), 'the marker opens the prompt');
    assert.ok(prompt.includes('格式必须严格如下：\n<ui_template_updates>\n{"updates":[{"id":"模板id","variables":{"变量路径":"新值"},"reason":"简短原因"}]}\n</ui_template_updates>'), 'the exact format block is model-facing copy');
    assert.ok(prompt.includes('没有变量变化也必须输出：\n<ui_template_updates>{"updates":[]}</ui_template_updates>\n'), 'the empty-updates example line is exact');
    assert.ok(prompt.includes('\n模板变量如下：\n'));
    assert.ok(prompt.includes('\n    "id": "t1",\n'), 'the payload is pretty-printed at the documented indent');
    assert.ok(prompt.includes('"variableSchema": ""'), 'a template without a schema still ships the empty key');
    assert.ok(prompt.includes('"name": "状态栏"'));
    assert.ok(prompt.includes('"hp": 10'));
    assert.ok(prompt.includes('reasoning/CoT'));
});

test('a nameless template falls back to the UI模板 placeholder in the payload', () => {
    const { deps } = makeDeps({ templates: [template({ name: '' })] });
    const prompt = useUiTemplateMainModelUpdates(deps).buildMainModelUiTemplateUpdatePrompt();
    assert.ok(prompt.includes('"name": "UI模板"'));
});

test('applyMainModelUiTemplateUpdates is inert when disabled or given no message', () => {
    const { deps, calls } = makeDeps({ templates: [template()] });
    const { applyMainModelUiTemplateUpdates } = useUiTemplateMainModelUpdates(deps);
    assert.deepEqual(applyMainModelUiTemplateUpdates(null), { handled: false, changed: false });
    calls.marks.length = 0;
    deps.settings.uiTemplateEnabled = false;
    const msg = { id: 'm1', role: 'assistant', content: `正文${block('{"updates":[]}')}` };
    assert.deepEqual(applyMainModelUiTemplateUpdates(msg), { handled: false, changed: false });
    assert.equal(msg.content.includes('<ui_template_updates>'), true, 'disabled leaves the message alone');
    assert.equal(calls.marks.length, 0);
    deps.settings.uiTemplateEnabled = true;
    deps.settings.uiTemplateMainModelAnalysis = false;
    assert.deepEqual(applyMainModelUiTemplateUpdates(msg), { handled: false, changed: false });
});

test('a reply without the block marks skipped and asks for the analysis fallback', () => {
    const { deps, calls } = makeDeps({ templates: [template()], history: [{ id: 'm1', role: 'assistant', content: '正文没有块' }] });
    const { applyMainModelUiTemplateUpdates } = useUiTemplateMainModelUpdates(deps);
    const msg = deps.chatHistory.value[0];
    const result = applyMainModelUiTemplateUpdates(msg);
    assert.deepEqual(result, { handled: false, changed: false, needsFallback: true });
    assert.deepEqual(calls.marks, [['skipped', '主模型未返回变量块', 0, 'm1']]);
    assert.equal(calls.attach.length, 1, 'the panel still re-renders before the early return');
    assert.equal(msg.content, '正文没有块', 'content is untouched');
    assert.equal(calls.saveGlobal, 0);
});

test('an unparseable block strips content, fails the status and asks for the fallback', () => {
    const { deps, calls } = makeDeps({ templates: [template()], history: [{ id: 'm2', role: 'assistant', content: `正文\n${block('完全不是JSON')}` }] });
    const { applyMainModelUiTemplateUpdates } = useUiTemplateMainModelUpdates(deps);
    const msg = deps.chatHistory.value[0];
    const result = applyMainModelUiTemplateUpdates(msg);
    assert.deepEqual(result, { handled: true, changed: false, needsFallback: true });
    assert.deepEqual(calls.fails, [['变量分析失败', 'm2']]);
    assert.equal(msg.content, '正文', 'the broken block is stripped from the displayed text');
    assert.equal(calls.saveGlobal, 0);
});

test('an empty updates list strips the block and marks 无变化 without saving', () => {
    const { deps, calls } = makeDeps({ templates: [template()], history: [{ id: 'm3', role: 'assistant', content: `正文\n${block('{"updates":[]}')}` }] });
    const { applyMainModelUiTemplateUpdates } = useUiTemplateMainModelUpdates(deps);
    const msg = deps.chatHistory.value[0];
    const result = applyMainModelUiTemplateUpdates(msg);
    assert.deepEqual(result, { handled: true, changed: false });
    assert.deepEqual(calls.marks, [['skipped', '无变化', 0, 'm3']]);
    assert.equal(msg.content, '正文');
    assert.equal(calls.saveGlobal, 0);
    assert.deepEqual(calls.saveData, []);
});

test('a successful update lands the variables, logs the change and persists', () => {
    const { deps, calls } = makeDeps({
        templates: [template()],
        history: [{ id: 'm4', role: 'assistant', content: `正文\n${block('{"updates":[{"id":"t1","variables":{"hp":5},"reason":"受伤"}]}')}` }]
    });
    const { applyMainModelUiTemplateUpdates } = useUiTemplateMainModelUpdates(deps);
    const msg = deps.chatHistory.value[0];
    const result = applyMainModelUiTemplateUpdates(msg);
    assert.deepEqual(result, { handled: true, changed: true });
    assert.equal(deps.library.activeUiTemplates.value[0].variableState.hp, 5);
    const log = deps.library.activeUiTemplates.value[0].changeLog[0];
    assert.equal(log.source, 'main_model');
    assert.equal(log.model, 'test-model', 'the model defaults to settings.model');
    assert.equal(log.turn, 3, 'the turn comes from getAssistantTurnAtIndex');
    assert.equal(log.reason, '受伤');
    assert.deepEqual(log.changes.hp, { from: 10, to: 5 });
    assert.equal(msg.content, '正文');
    assert.equal(calls.attach.length, 2, 'the panel renders before and after the apply');
    assert.equal(calls.saveGlobal, 1);
    assert.deepEqual(calls.saveData, [{ saveMemories: false }]);
    assert.deepEqual(calls.marks, [['success', '更新 1 项', 0, 'm4']]);
});

test('an explicit model argument overrides settings.model in the change log', () => {
    const { deps } = makeDeps({
        templates: [template()],
        history: [{ id: 'm5', role: 'assistant', content: `正文\n${block('{"updates":[{"id":"t1","variables":{"hp":1},"reason":""}]}')}` }]
    });
    const { applyMainModelUiTemplateUpdates } = useUiTemplateMainModelUpdates(deps);
    applyMainModelUiTemplateUpdates(deps.chatHistory.value[0], 'override-model');
    assert.equal(deps.library.activeUiTemplates.value[0].changeLog[0].model, 'override-model');
});

test('updates match by name, and by single-template fallback when neither id nor name is given', () => {
    const byName = makeDeps({
        templates: [template()],
        history: [{ id: 'm6', role: 'assistant', content: `正文\n${block('{"updates":[{"name":"状态栏","variables":{"mp":9},"reason":""}]}')}` }]
    });
    useUiTemplateMainModelUpdates(byName.deps).applyMainModelUiTemplateUpdates(byName.deps.chatHistory.value[0]);
    assert.equal(byName.deps.library.activeUiTemplates.value[0].variableState.mp, 9);

    const single = makeDeps({
        templates: [template()],
        history: [{ id: 'm7', role: 'assistant', content: `正文\n${block('{"updates":[{"variables":{"hp":2},"reason":""}]}')}` }]
    });
    useUiTemplateMainModelUpdates(single.deps).applyMainModelUiTemplateUpdates(single.deps.chatHistory.value[0]);
    assert.equal(single.deps.library.activeUiTemplates.value[0].variableState.hp, 2);

    const ambiguous = makeDeps({
        templates: [template(), template({ id: 't2', name: '第二张' })],
        history: [{ id: 'm8', role: 'assistant', content: `正文\n${block('{"updates":[{"variables":{"hp":2},"reason":""}]}')}` }]
    });
    const result = useUiTemplateMainModelUpdates(ambiguous.deps).applyMainModelUiTemplateUpdates(ambiguous.deps.chatHistory.value[0]);
    assert.deepEqual(result, { handled: true, changed: false }, 'no target with two candidates — skipped');
    assert.equal(ambiguous.deps.library.activeUiTemplates.value[0].variableState.hp, 10);
});

test('buildUiTemplateContextSystemPrompt gates on sub-model mode and a complete turn', () => {
    const { deps, calls } = makeDeps({ templates: [template()], latestTurn: { turn: 4 }, stateAtTurn: { hp: 5 } });
    const ui = useUiTemplateMainModelUpdates(deps);
    assert.equal(ui.buildUiTemplateContextSystemPrompt(), '');
    calls.states.length = 0;
    deps.settings.uiTemplateMainModelAnalysis = false;
    const prompt = ui.buildUiTemplateContextSystemPrompt();
    assert.ok(prompt.includes('<ui_template_state_context>\n  <description>'), 'the wrapper opens with the description section');
    assert.ok(prompt.includes('</template_state>\n</ui_template_state_context>'), 'the last section closes flush against the wrapper');
    assert.ok(prompt.includes('<template_state name="状态栏">'), 'the template name is escaped into the section title');
    assert.ok(prompt.includes('  <template_state name="状态栏">\n    {\n      "hp": 5\n    }\n  </template_state>'), 'the section block keeps its exact shape');
    assert.ok(prompt.includes('"hp": 5'));
    assert.deepEqual(calls.states, [{ templateId: 't1', turn: 4 }]);
    // turn 1 is a valid reference turn (only the <= 0 gate excludes)
    const firstTurn = makeDeps({ templates: [template()], latestTurn: { turn: 1 }, stateAtTurn: { hp: 5 } });
    firstTurn.deps.settings.uiTemplateMainModelAnalysis = false;
    assert.ok(useUiTemplateMainModelUpdates(firstTurn.deps).buildUiTemplateContextSystemPrompt().includes('<ui_template_state_context>'), 'turn 1 still builds the snapshot');
    deps.settings.uiTemplateMainModelAnalysis = true;
    assert.equal(ui.buildUiTemplateContextSystemPrompt(), '', 'main-model mode never injects the snapshot');
    deps.settings.uiTemplateMainModelAnalysis = false;
    deps.settings.uiTemplateInjectContext = false;
    assert.equal(ui.buildUiTemplateContextSystemPrompt(), '', 'injection off means no snapshot either');
});

test('a no-op update (same value) strips the block and marks 无变化 without saving', () => {
    const { deps, calls } = makeDeps({
        templates: [template()],
        history: [{ id: 'm9', role: 'assistant', content: `正文\n${block('{"updates":[{"id":"t1","variables":{"hp":10},"reason":""}]}')}` }]
    });
    const { applyMainModelUiTemplateUpdates } = useUiTemplateMainModelUpdates(deps);
    const result = applyMainModelUiTemplateUpdates(deps.chatHistory.value[0]);
    assert.deepEqual(result, { handled: true, changed: false }, 're-writing the current value is not a change');
    assert.deepEqual(calls.marks, [['skipped', '无变化', 0, 'm9']]);
    assert.equal(calls.saveGlobal, 0);
    assert.deepEqual(calls.saveData, []);
});

test('the message is resolved through chatHistory by id when a different object is passed', () => {
    const { deps } = makeDeps({
        templates: [template()],
        history: [{ id: 'm10', role: 'assistant', content: `正文\n${block('{"updates":[{"id":"t1","variables":{"hp":3},"reason":""}]}')}` }]
    });
    const { applyMainModelUiTemplateUpdates } = useUiTemplateMainModelUpdates(deps);
    // the real callers may hold a different object for the same history entry
    const detached = { id: 'm10', role: 'assistant', content: deps.chatHistory.value[0].content };
    const result = applyMainModelUiTemplateUpdates(detached);
    assert.deepEqual(result, { handled: true, changed: true });
    assert.equal(detached.content, '正文', 'the passed object is the one stripped');
    assert.equal(deps.chatHistory.value[0].content.includes('<ui_template_updates>'), true, 'the history copy keeps its own content');
    assert.equal(deps.library.activeUiTemplates.value[0].changeLog[0].turn, 3, 'the id lookup still resolves the turn');
});

test('buildUiTemplateContextSystemPrompt returns empty without a turn or empty states', () => {
    const noTurn = makeDeps({ templates: [template()], latestTurn: null, stateAtTurn: { hp: 5 } });
    noTurn.deps.settings.uiTemplateMainModelAnalysis = false;
    assert.equal(useUiTemplateMainModelUpdates(noTurn.deps).buildUiTemplateContextSystemPrompt(), '');
    assert.equal(noTurn.calls.states.length, 0, 'the turn gate runs before any state building');

    const emptyState = makeDeps({ templates: [template()], latestTurn: { turn: 2 }, stateAtTurn: {} });
    emptyState.deps.settings.uiTemplateMainModelAnalysis = false;
    assert.equal(useUiTemplateMainModelUpdates(emptyState.deps).buildUiTemplateContextSystemPrompt(), '');
});
