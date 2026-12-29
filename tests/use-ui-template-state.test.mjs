// Behavior tests for useUiTemplateState (arch slimming C7).
// The composable owns the UI template library: global list, editing dialog
// state, ensure/normalize helpers, merged read models and the editor CRUD.
// Fixtures mirror the app wiring: currentCharacter is a ref, the editor flag
// is a ref, and saveData/showToast/confirmAction are recording stubs.
import assert from 'node:assert/strict';
import test from 'node:test';
import { ref } from 'vue';
import { useUiTemplateState } from '../src/composables/useUiTemplateState.mjs';

const makeDeps = ({ character = null, editorOpen = ref(false) } = {}) => {
    const calls = { saveData: 0, toasts: [], confirm: null };
    const deps = {
        currentCharacter: ref(character),
        showUiTemplateEditor: editorOpen,
        saveData: () => { calls.saveData += 1; },
        showToast: (message, type = 'info', duration = 2000) => { calls.toasts.push({ message, type, duration }); },
        confirmAction: (message, callback) => { calls.confirm = { message, callback }; }
    };
    return { deps, calls };
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

test('the composable exposes the library state, read models and editor actions', () => {
    const { deps } = makeDeps();
    const ui = useUiTemplateState(deps);
    for (const key of ['globalUiTemplates', 'showUiTemplateSettings', 'editingUiTemplate', 'currentUiTemplates', 'activeUiTemplates',
        'ensureCurrentUiTemplates', 'ensureGlobalUiTemplates', 'createUiTemplate', 'editUiTemplate', 'saveUiTemplate',
        'deleteUiTemplate', 'renderEditingUiTemplatePreview', 'renderUiTemplateHtml', 'handleUiTemplateClick',
        'normalizeCharacterUiTemplates', 'formatUiTemplateChangeValue', 'uiTemplatePlacementOptions']) {
        assert.ok(ui[key] !== undefined, `missing export: ${key}`);
    }
    assert.equal(ui.globalUiTemplates.value.length, 0, 'starts with an empty global list');
    assert.equal(ui.showUiTemplateSettings.value, false, 'the settings panel starts closed');
    assert.equal(ui.editingUiTemplate.tab, 'history', 'the editing dialog starts on the history tab');
});

test('ensureCurrentUiTemplates normalizes a malformed card list in place', () => {
    const character = { uuid: 'char-1', uiTemplates: [{ name: '旧卡', htmlTemplate: '<div/>' }] };
    const { deps } = makeDeps({ character });
    const ui = useUiTemplateState(deps);
    const list = ui.ensureCurrentUiTemplates();
    assert.equal(list, deps.currentCharacter.value.uiTemplates, 'the card holder now holds the normalized array (assigned through the reactive ref)');
    const entry = list[0];
    assert.match(entry.id, UUID_RE, 'missing ids are generated');
    assert.equal(entry.scope, 'character');
    assert.equal(entry.name, '旧卡');
    assert.equal(entry.enabled, true);
    assert.equal(entry.placement, 'bottom');
});

test('ensureCurrentUiTemplates returns an empty list and creates the array holder', () => {
    const character = { uuid: 'char-2' };
    const { deps } = makeDeps({ character });
    const ui = useUiTemplateState(deps);
    assert.deepEqual(ui.ensureCurrentUiTemplates(), []);
    assert.deepEqual(deps.currentCharacter.value.uiTemplates, []);
    const empty = useUiTemplateState({ currentCharacter: ref(null), showUiTemplateEditor: ref(false), saveData() {}, showToast() {}, confirmAction() {} });
    assert.deepEqual(empty.ensureCurrentUiTemplates(), []);
});

test('ensureGlobalUiTemplates normalizes the global list in place', () => {
    const { deps } = makeDeps();
    const ui = useUiTemplateState(deps);
    ui.globalUiTemplates.value = [{ name: '全局卡', scope: 'global', id: 'fixed-id' }];
    const list = ui.ensureGlobalUiTemplates();
    assert.equal(list, ui.globalUiTemplates.value);
    assert.equal(list[0].id, 'fixed-id', 'valid ids survive');
    ui.globalUiTemplates.value = [{ name: '坏卡' }];
    const normalized = ui.ensureGlobalUiTemplates();
    assert.equal(normalized[0].scope, 'global');
    assert.match(normalized[0].id, UUID_RE);
});

test('currentUiTemplates merges both scopes ordered by order desc and activeUiTemplates filters disabled', () => {
    const character = { uuid: 'char-3', uiTemplates: [{ id: 'c1', name: '角色卡', scope: 'character', order: 5, enabled: false }] };
    const { deps } = makeDeps({ character });
    const ui = useUiTemplateState(deps);
    ui.globalUiTemplates.value = [
        { id: 'g-x', name: '低位全局', scope: 'global', order: 5 },
        { id: 'g-y', name: '高位全局', scope: 'global', order: 100 }
    ];
    assert.deepEqual(ui.currentUiTemplates.value.map((t) => t.id), ['g-y', 'g-x', 'c1'], 'order desc; equal orders keep the merged insertion order');
    assert.deepEqual(ui.activeUiTemplates.value.map((t) => t.id), ['g-y', 'g-x'], 'disabled templates drop out of the active list');
    const unsorted = { uuid: 'char-3b', uiTemplates: [{ id: 'c2', name: '无序卡', scope: 'character' }] };
    const { deps: depsB } = makeDeps({ character: unsorted });
    const uiB = useUiTemplateState(depsB);
    uiB.globalUiTemplates.value = [{ id: 'g1', name: '一级', scope: 'global', order: 1 }];
    assert.deepEqual(uiB.currentUiTemplates.value.map((t) => t.id), ['g1', 'c2'], 'a missing order sorts as 0 (below order 1)');
    // a missing order (0) sorts AFTER an explicit order 1 even when it comes
    // first in the list (descending order, index order contradicting)
    const mixed = { uuid: 'char-3c', uiTemplates: [{ id: 'c-m', name: '无序', scope: 'character' }, { id: 'c-a', name: '一级', scope: 'character', order: 1 }] };
    const { deps: depsC } = makeDeps({ character: mixed });
    const uiC = useUiTemplateState(depsC);
    assert.deepEqual(uiC.currentUiTemplates.value.map((t) => t.id), ['c-a', 'c-m'], 'missing order sorts as 0 inside the same list');
});

test('formatUiTemplateChangeValue renders scalars plainly and empty values as 空', () => {
    const { deps } = makeDeps();
    const ui = useUiTemplateState(deps);
    assert.equal(ui.formatUiTemplateChangeValue('88'), '88');
    assert.deepEqual(JSON.parse(ui.formatUiTemplateChangeValue({ hp: '88' })), { hp: '88' });
    assert.equal(ui.formatUiTemplateChangeValue(''), '空');
});

test('renderUiTemplateHtml renders variables and strips code fences', () => {
    const { deps } = makeDeps();
    const ui = useUiTemplateState(deps);
    assert.equal(ui.renderUiTemplateHtml(null), '');
    assert.equal(ui.renderUiTemplateHtml({ htmlTemplate: '', variableState: {} }), '');
    const fenced = ui.renderUiTemplateHtml({ htmlTemplate: '```html\n<div>{{hp}}</div>\n```', variableState: { hp: '60' } });
    assert.equal(fenced, '<div>60</div>');
});

test('handleUiTemplateClick dispatches data-slash commands found via composedPath', () => {
    const { deps } = makeDeps();
    const ui = useUiTemplateState(deps);
    const originals = { window: globalThis.window };
    const dispatched = [];
    globalThis.window = { triggerSlash: (command) => dispatched.push(command) };
    try {
        const trigger = { getAttribute: (name) => (name === 'data-slash' ? '/dance' : null) };
        const prevented = [];
        const event = {
            composedPath: () => [{}, trigger],
            preventDefault: () => prevented.push('default'),
            stopPropagation: () => prevented.push('propagation')
        };
        ui.handleUiTemplateClick(event);
        assert.deepEqual(dispatched, ['/dance']);
        assert.deepEqual(prevented, ['default', 'propagation']);
        dispatched.length = 0;
        ui.handleUiTemplateClick({ composedPath: () => [{}], preventDefault() {}, stopPropagation() {} });
        assert.equal(dispatched.length, 0, 'no trigger: nothing happens');
        ui.handleUiTemplateClick({ composedPath: () => [{ getAttribute: () => null }], preventDefault() {}, stopPropagation() {} });
        assert.equal(dispatched.length, 0, 'an empty command is ignored');
        // no composedPath: fall back to target.closest('[data-slash]')
        const closestTrigger = { getAttribute: (name) => (name === 'data-slash' ? '/bow' : null) };
        ui.handleUiTemplateClick({
            target: { closest: (selector) => (selector === '[data-slash]' ? closestTrigger : null) },
            preventDefault() {},
            stopPropagation() {}
        });
        assert.deepEqual(dispatched, ['/bow'], 'the closest() fallback reaches the same dispatch');
    } finally {
        globalThis.window = originals.window;
    }
});

test('renderEditingUiTemplatePreview reads the editing data and tolerates broken JSON', () => {
    const { deps } = makeDeps();
    const ui = useUiTemplateState(deps);
    ui.editingUiTemplate.data = {
        htmlTemplate: '<b>{{hp}}</b>',
        variableStateText: '{"hp":"77"}',
        previewVariableState: { hp: '60' }
    };
    assert.equal(ui.renderEditingUiTemplatePreview(), '<b>77</b>');
    ui.editingUiTemplate.data = {
        htmlTemplate: '<b>{{hp}}</b>',
        variableStateText: '{broken',
        previewVariableState: { hp: '60' }
    };
    assert.equal(ui.renderEditingUiTemplatePreview(), '<b>60</b>', 'falls back to the open-time variables');
    ui.editingUiTemplate.data = {
        htmlTemplate: '<b>{{hp}}</b>',
        variableStateText: '',
        previewVariableState: { hp: '60' }
    };
    assert.equal(ui.renderEditingUiTemplatePreview(), '<b></b>', 'an empty state text parses as an empty object, not the preview state');
});

test('createUiTemplate opens the editor on a normalized template for the right scope', () => {
    const { deps, calls } = makeDeps();
    const ui = useUiTemplateState(deps);
    ui.createUiTemplate();
    assert.equal(ui.editingUiTemplate.id, undefined);
    assert.equal(ui.editingUiTemplate.tab, 'edit');
    assert.equal(deps.showUiTemplateEditor.value, true);
    assert.equal(ui.editingUiTemplate.data.scope, 'global', 'no character selected: global scope');
    assert.equal(ui.editingUiTemplate.data.name, 'UI模板');
    assert.ok(ui.editingUiTemplate.data.variableStateText.includes('{'));
    deps.currentCharacter.value = { uuid: 'char-4' };
    ui.createUiTemplate();
    assert.equal(ui.editingUiTemplate.data.scope, 'character', 'a selected character binds the new template to the card');
    assert.equal(calls.saveData, 0, 'creating writes nothing by itself');
});

test('editUiTemplate opens on the history tab and rejects out-of-range indexes', () => {
    const character = { uuid: 'char-5', uiTemplates: [{ id: 'c9', name: '卡', scope: 'character', initialVariableState: { hp: '1' }, variableState: { hp: '2' } }] };
    const { deps } = makeDeps({ character });
    const ui = useUiTemplateState(deps);
    ui.editUiTemplate(3);
    assert.equal(deps.showUiTemplateEditor.value, false, 'out of range: editor stays closed');
    ui.editUiTemplate(0);
    assert.equal(ui.editingUiTemplate.id, 'c9');
    assert.equal(ui.editingUiTemplate.tab, 'history');
    assert.equal(deps.showUiTemplateEditor.value, true);
    assert.equal(ui.editingUiTemplate.data.variableStateText, '{\n  "hp": "1"\n}', 'the dialog edits the INITIAL state text (runtime survives re-save)');
});

test('saveUiTemplate writes a new template into the character list and toasts', () => {
    const character = { uuid: 'char-6', uiTemplates: [] };
    const { deps, calls } = makeDeps({ character });
    const ui = useUiTemplateState(deps);
    ui.createUiTemplate();
    ui.editingUiTemplate.data.name = '新卡';
    ui.editingUiTemplate.data.htmlTemplate = '<div>{{hp}}</div>';
    ui.editingUiTemplate.data.variableStateText = '{"hp":"60"}';
    ui.editingUiTemplate.data.variableSchemaText = '';
    ui.saveUiTemplate();
    assert.equal(character.uiTemplates.length, 1);
    assert.equal(character.uiTemplates[0].name, '新卡');
    assert.deepEqual(character.uiTemplates[0].variableState, { hp: '60' });
    assert.equal(character.uiTemplates[0].variableStateText, undefined, 'dialog-only fields are stripped');
    assert.equal(deps.showUiTemplateEditor.value, false);
    assert.equal(calls.saveData, 1);
    assert.deepEqual(calls.toasts, [{ message: 'UI模板已保存', type: 'success', duration: 4000 }]);
});

test('saveUiTemplate parses the schema text (JSON or raw) and saves global scope without a character', () => {
    const { deps, calls } = makeDeps();
    const ui = useUiTemplateState(deps);
    ui.editingUiTemplate.data = {
        scope: 'global',
        name: '无角色全局卡',
        htmlTemplate: '<div/>',
        variableStateText: '{"gold":"1"}',
        variableSchemaText: '{"gold":{"type":"string"}}'
    };
    ui.saveUiTemplate();
    assert.equal(ui.globalUiTemplates.value.length, 1, 'a global template saves without a selected character');
    assert.deepEqual(ui.globalUiTemplates.value[0].variableSchema, { gold: { type: 'string' } });
    assert.deepEqual(calls.toasts, [{ message: 'UI模板已保存', type: 'success', duration: 4000 }]);
    ui.editingUiTemplate.id = undefined;
    ui.editingUiTemplate.data = {
        scope: 'global',
        name: '坏schema卡',
        variableStateText: '{}',
        variableSchemaText: 'not json at all'
    };
    ui.saveUiTemplate();
    assert.equal(ui.globalUiTemplates.value[1].variableSchema, 'not json at all', 'a non-JSON schema is kept as raw text');
});

test('saveUiTemplate flags risky templates with a warning toast', () => {
    const character = { uuid: 'char-7', uiTemplates: [] };
    const { deps, calls } = makeDeps({ character });
    const ui = useUiTemplateState(deps);
    ui.createUiTemplate();
    ui.editingUiTemplate.data.name = '脚本卡';
    ui.editingUiTemplate.data.htmlTemplate = '<div onclick="x()">hi</div>';
    ui.editingUiTemplate.data.variableStateText = '{}';
    ui.saveUiTemplate();
    assert.deepEqual(calls.toasts, [{ message: 'UI模板已保存（含可执行脚本，请确认来源可信）', type: 'warning', duration: 4000 }]);
});

test('saveUiTemplate rejects broken variable JSON without writing', () => {
    const character = { uuid: 'char-8', uiTemplates: [] };
    const { deps, calls } = makeDeps({ character });
    const ui = useUiTemplateState(deps);
    ui.createUiTemplate();
    ui.editingUiTemplate.data.name = '坏卡';
    ui.editingUiTemplate.data.variableStateText = '{broken';
    ui.saveUiTemplate();
    assert.equal(character.uiTemplates.length, 0);
    assert.equal(deps.showUiTemplateEditor.value, true, 'the editor stays open');
    assert.deepEqual(calls.toasts, [{ message: '变量 JSON 格式不正确', type: 'error', duration: 2000 }]);
    assert.equal(calls.saveData, 0);
    // an EMPTY state text parses as an empty initial state and still saves
    calls.toasts.length = 0;
    ui.editingUiTemplate.data.name = '空初始卡';
    ui.editingUiTemplate.data.variableStateText = '';
    ui.saveUiTemplate();
    assert.deepEqual(deps.currentCharacter.value.uiTemplates[0].initialVariableState, {}, 'empty text saves an empty initial state');
    assert.deepEqual(calls.toasts, [{ message: 'UI模板已保存', type: 'success', duration: 4000 }]);
});

test('re-saving a template keeps its runtime state and can move scopes', () => {
    const character = { uuid: 'char-9', uiTemplates: [] };
    const { deps, calls } = makeDeps({ character });
    const ui = useUiTemplateState(deps);
    ui.createUiTemplate();
    ui.editingUiTemplate.data.name = '搬家卡';
    ui.editingUiTemplate.data.variableStateText = '{"hp":"65"}';
    ui.saveUiTemplate();
    assert.deepEqual(character.uiTemplates[0].variableState, { hp: '65' });
    // simulate runtime progress, then re-edit with a new initial state
    character.uiTemplates[0].variableState = { hp: '70' };
    ui.editUiTemplate(0);
    ui.editingUiTemplate.data.variableStateText = '{"hp":"66"}';
    ui.saveUiTemplate();
    assert.deepEqual(character.uiTemplates[0].initialVariableState, { hp: '66' }, 'the initial state follows the dialog');
    assert.deepEqual(character.uiTemplates[0].variableState, { hp: '70' }, 'the runtime state survives the re-save');
    const cardList = () => deps.currentCharacter.value.uiTemplates;
    assert.equal(cardList().length, 1, 're-saving replaces in place instead of appending');
    assert.equal(calls.saveData, 2);
    // move to global scope: out of the card list, into the global one — and a
    // sibling card template must survive the removal
    cardList().push({ id: 'sibling', name: '同门卡', scope: 'character' });
    ui.editUiTemplate(0);
    ui.editingUiTemplate.data.scope = 'global';
    ui.saveUiTemplate();
    assert.equal(cardList().length, 1, 'the card list no longer holds the moved template but keeps its sibling');
    assert.equal(cardList()[0].name, '同门卡');
    assert.equal(ui.globalUiTemplates.value.length, 1);
    assert.equal(ui.globalUiTemplates.value[0].scope, 'global');
});

test('saveUiTemplate without a character refuses a character-scope save', () => {
    const { deps, calls } = makeDeps();
    const ui = useUiTemplateState(deps);
    ui.editingUiTemplate.data = { scope: 'character', name: 'x', variableStateText: '{}' };
    ui.saveUiTemplate();
    assert.equal(calls.saveData, 0);
    assert.equal(calls.toasts.length, 0);
});

test('deleteUiTemplate asks and removes through the confirm flow', async () => {
    const character = { uuid: 'char-10', uiTemplates: [{ id: 'cd', name: '待删', scope: 'character' }, { id: 'keep', name: '留下的', scope: 'character' }] };
    const { deps, calls } = makeDeps({ character });
    const ui = useUiTemplateState(deps);
    ui.deleteUiTemplate(0);
    assert.equal(calls.confirm.message, '确定要删除这个UI模板吗？将移入回收站，30 天内可恢复。');
    assert.equal(character.uiTemplates.length, 2, 'nothing happens before the confirm');
    await calls.confirm.callback();
    assert.equal(character.uiTemplates.length, 1, 'exactly the targeted template is removed');
    assert.equal(character.uiTemplates[0].name, '留下的');
    assert.equal(calls.saveData, 1);
    assert.deepEqual(calls.toasts, [{ message: 'UI模板已删除', type: 'success', duration: 2000 }]);
});

test('saveUiTemplate with a stale editing id only appends (no blind removal)', () => {
    const character = { uuid: 'char-11', uiTemplates: [{ id: 'a', name: '甲', scope: 'character' }, { id: 'b', name: '乙', scope: 'character' }] };
    const { deps } = makeDeps({ character });
    const ui = useUiTemplateState(deps);
    // the dialog points at an id that is no longer in the list: the old-list
    // cleanup must skip, and the save appends
    ui.editingUiTemplate.id = 'ghost';
    ui.editingUiTemplate.tab = 'edit';
    ui.editingUiTemplate.data = { scope: 'character', name: '新卡', variableStateText: '{}' };
    ui.saveUiTemplate();
    const list = deps.currentCharacter.value.uiTemplates;
    assert.equal(list.length, 3, 'the two existing templates survive a ghost-id save');
    assert.deepEqual(list.map((t) => t.name), ['甲', '乙', '新卡']);
    assert.equal(deps.showUiTemplateEditor.value, false);
});

test('deleteUiTemplate ignores an out-of-range index without a confirm', async () => {
    const character = { uuid: 'char-12', uiTemplates: [{ id: 'a', name: '甲', scope: 'character' }, { id: 'b', name: '乙', scope: 'character' }] };
    const { deps, calls } = makeDeps({ character });
    const ui = useUiTemplateState(deps);
    // the dialog was opened against a list that has since shrunk: the index
    // no longer resolves. Since 2026-12-29 the guard sits BEFORE the confirm
    // — a stale index must not snapshot (null head = unrestorable) and must
    // never reach splice(-1, 1), which would drop the last real template.
    deps.currentCharacter.value.uiTemplates.pop();
    ui.deleteUiTemplate(1);
    assert.equal(calls.confirm, null, 'no confirm dialog for a stale index');
    const list = deps.currentCharacter.value.uiTemplates;
    assert.equal(list.length, 1, 'the remaining template survives an out-of-range delete');
    assert.equal(list[0].name, '甲');
    assert.deepEqual(calls.toasts, [], 'nothing is toasted for a no-op');
});

test('normalizeCharacterUiTemplates maps card templates and empties non-arrays', () => {
    const { deps } = makeDeps();
    const ui = useUiTemplateState(deps);
    const char = { uiTemplates: [{ name: 'x' }] };
    ui.normalizeCharacterUiTemplates(char);
    assert.equal(char.uiTemplates[0].scope, 'character');
    assert.match(char.uiTemplates[0].id, UUID_RE);
    const broken = {};
    ui.normalizeCharacterUiTemplates(broken);
    assert.deepEqual(broken.uiTemplates, []);
});

test('uiTemplatePlacementOptions lists both placements', () => {
    const { deps } = makeDeps();
    const ui = useUiTemplateState(deps);
    assert.deepEqual(ui.uiTemplatePlacementOptions, [
        { value: 'top', label: '对话顶部' },
        { value: 'bottom', label: '对话底部' }
    ]);
});

test('ensure helpers leave already-valid lists untouched (same array reference)', () => {
    const character = { uuid: 'char-ok', uiTemplates: [{ id: 'ok-1', name: '已归一', scope: 'character' }] };
    const { deps } = makeDeps({ character });
    const ui = useUiTemplateState(deps);
    const first = ui.ensureCurrentUiTemplates();
    const again = ui.ensureCurrentUiTemplates();
    assert.equal(again, first, 'a valid list is not renormalized');
    ui.globalUiTemplates.value = [{ id: 'g-ok', name: '全局已归一', scope: 'global' }];
    const gFirst = ui.ensureGlobalUiTemplates();
    assert.equal(ui.ensureGlobalUiTemplates(), gFirst, 'a valid global list is not renormalized');
});

test('ensure helpers force their own scope onto foreign entries', () => {
    const character = { uuid: 'char-foreign', uiTemplates: [{ id: 'foreign', name: '串域卡', scope: 'global' }] };
    const { deps } = makeDeps({ character });
    const ui = useUiTemplateState(deps);
    const list = ui.ensureCurrentUiTemplates();
    assert.equal(list[0].scope, 'character', 'a global-scope entry on a card is renormalized to character');
    const { deps: deps2 } = makeDeps();
    const ui2 = useUiTemplateState(deps2);
    ui2.globalUiTemplates.value = [{ id: 'c-in-g', name: '串域全局卡', scope: 'character' }];
    assert.equal(ui2.ensureGlobalUiTemplates()[0].scope, 'global', 'a character-scope entry in the global list is renormalized to global');
});
