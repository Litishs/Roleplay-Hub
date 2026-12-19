// useActiveTools (architecture slimming B1b) — the definition-side state of
// the active-tool domain, moved out of app.mjs setup() into a self-held
// composable. The two operations are byte-identical to their app.mjs
// originals, so the behavior tests pin what the tool panel, the plugin
// contribution merge and the generation pipeline rely on; the wiring tests
// pin how app.mjs consumes the composable.
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { isRef, isReactive, watch } from 'vue';
import { useActiveTools } from '../src/composables/useActiveTools.mjs';
import {
    createDefaultActiveTool,
    createDefaultGrepTool,
    createDefaultWebTool,
    getDefaultActiveToolDefinitions
} from '../src/modules/active-tools-definitions.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const app = readFileSync(join(root, 'src/modules/app.mjs'), 'utf8');
const ids = (tools) => tools.map(tool => tool.id);

// ---- state ----

test('useActiveTools: a fresh instance holds the three default definitions', () => {
    const tools = useActiveTools();
    assert.deepEqual(tools.activeTools.value, [
        createDefaultActiveTool(),
        createDefaultGrepTool(),
        createDefaultWebTool()
    ]);
    // Fresh objects: editing the stored list never leaks into the defaults
    // another instance (or the normalizer) reads later.
    tools.activeTools.value[0].name = 'renamed';
    assert.equal(getDefaultActiveToolDefinitions()[0].name, createDefaultActiveTool().name);
    assert.equal(useActiveTools().activeTools.value[0].name, createDefaultActiveTool().name);
});

test('useActiveTools: exposes the settings flag and the editor draft', () => {
    const tools = useActiveTools();
    assert.equal(isRef(tools.activeTools), true);
    assert.equal(isRef(tools.showActiveToolSettings), true);
    assert.equal(tools.showActiveToolSettings.value, false);
    assert.equal(isReactive(tools.editingActiveTool), true);
    assert.deepEqual({ ...tools.editingActiveTool }, { id: undefined, data: {} });
    assert.equal(typeof tools.normalizeActiveTools, 'function');
    assert.equal(typeof tools.getEnabledActiveTools, 'function');
});

test('useActiveTools: instances do not share state', () => {
    const first = useActiveTools();
    const second = useActiveTools();
    first.activeTools.value = [];
    first.showActiveToolSettings.value = true;
    first.editingActiveTool.id = 'tool_grep';
    assert.equal(second.activeTools.value.length, 3);
    assert.equal(second.showActiveToolSettings.value, false);
    assert.equal(second.editingActiveTool.id, undefined);
});

test('useActiveTools: the editor draft is reactive', () => {
    const tools = useActiveTools();
    const seen = [];
    const stop = watch(() => [tools.editingActiveTool.id, tools.editingActiveTool.data.name], value => seen.push(value), { flush: 'sync' });
    tools.editingActiveTool.id = 'tool_grep';
    tools.editingActiveTool.data.name = 'Keyword search';
    stop();
    assert.deepEqual(seen, [['tool_grep', undefined], ['tool_grep', 'Keyword search']]);
});

test('useActiveTools: takes no deps bag (self-held, imports the pure modules directly)', () => {
    assert.equal(useActiveTools.length, 0);
});

// ---- normalizeActiveTools ----

test('normalizeActiveTools: a no-op call leaves the stored list alone', () => {
    const tools = useActiveTools();
    const before = tools.activeTools.value;
    let writes = 0;
    const stop = watch(tools.activeTools, () => { writes += 1; }, { flush: 'sync' });
    const result = tools.normalizeActiveTools();
    stop();
    assert.deepEqual(result, getDefaultActiveToolDefinitions());
    assert.equal(writes, 0, 'the JSON compare keeps an unchanged list from being replaced');
    assert.equal(tools.activeTools.value, before);
});

test('normalizeActiveTools: writes the normalized list back when the stored one drifted', () => {
    const tools = useActiveTools();
    tools.activeTools.value = [{ id: 'tool_grep', callName: 'tool_grep', name: '关键词检索', enabled: false }];
    let writes = 0;
    const stop = watch(tools.activeTools, () => { writes += 1; }, { flush: 'sync' });
    const result = tools.normalizeActiveTools();
    stop();
    assert.equal(writes, 1, 'a changed list is replaced once');
    assert.deepEqual(ids(result), ['tool_grep', 'tool_memory', 'tool_web']);
    assert.equal(result[0].enabled, false, 'a stored tool keeps its disabled flag');
    assert.deepEqual(tools.activeTools.value, result);
    assert.equal(result[0].name, createDefaultGrepTool().name, 'a default tool takes the default display fields');
});

test('normalizeActiveTools: an explicit list is normalized and stored as well', () => {
    const tools = useActiveTools();
    const result = tools.normalizeActiveTools([{ id: 'custom', callName: 'tool_notes', name: 'Notes', enabled: false }]);
    assert.deepEqual(ids(result), ['custom', 'tool_memory', 'tool_grep', 'tool_web']);
    assert.equal(result[0].callName, 'tool_notes');
    assert.equal(result[0].enabled, false);
    assert.deepEqual(tools.activeTools.value, result);
});

test('normalizeActiveTools: non-array input is treated as an empty list', () => {
    const tools = useActiveTools();
    for (const input of ['garbage', null, 7, {}]) {
        assert.deepEqual(ids(tools.normalizeActiveTools(input)), ['tool_memory', 'tool_grep', 'tool_web']);
    }
});

test('normalizeActiveTools: entries that normalize to nothing are dropped without throwing', () => {
    const tools = useActiveTools();
    // null / primitives are dropped by normalizeActiveTool; the removed world
    // book tool normalizes to null as well.
    const result = tools.normalizeActiveTools([null, 'x', 42, { id: 'tool_world', callName: 'tool_world' }]);
    assert.deepEqual(ids(result), ['tool_memory', 'tool_grep', 'tool_web']);
});

test('normalizeActiveTools: duplicates by call name merge — first entry wins, enabled is OR-ed', () => {
    const tools = useActiveTools();
    const result = tools.normalizeActiveTools([
        { id: 'x1', callName: 'tool_notes', name: 'First', enabled: false },
        { id: 'x2', callName: 'tool_notes', name: 'Second', enabled: true }
    ]);
    assert.deepEqual(ids(result), ['x1', 'tool_memory', 'tool_grep', 'tool_web']);
    assert.equal(result[0].name, 'First');
    assert.equal(result[0].enabled, true);
});

test('normalizeActiveTools: both duplicates disabled stay disabled', () => {
    const tools = useActiveTools();
    const result = tools.normalizeActiveTools([
        { id: 'tool_grep', callName: 'tool_grep', enabled: false },
        { id: 'tool_grep', callName: 'tool_grep', enabled: false }
    ]);
    assert.deepEqual(ids(result), ['tool_grep', 'tool_memory', 'tool_web']);
    assert.equal(result[0].enabled, false);
});

test('normalizeActiveTools: duplicates by id merge even when the call names differ', () => {
    const tools = useActiveTools();
    const result = tools.normalizeActiveTools([
        { id: 'dup', callName: 'tool_a', enabled: false },
        { id: 'dup', callName: 'tool_b', enabled: true }
    ]);
    assert.deepEqual(ids(result), ['dup', 'tool_memory', 'tool_grep', 'tool_web']);
    assert.equal(result[0].callName, 'tool_a', 'the first entry keeps its call name');
    assert.equal(result[0].enabled, true);
});

test('normalizeActiveTools: missing default tools are appended in default order', () => {
    const tools = useActiveTools();
    const result = tools.normalizeActiveTools([{ id: 'tool_web', callName: 'tool_web', enabled: true }]);
    assert.deepEqual(ids(result), ['tool_web', 'tool_memory', 'tool_grep']);
    assert.deepEqual(result[1], createDefaultActiveTool());
    assert.deepEqual(result[2], createDefaultGrepTool());
    // A default tool is recognized by call name too, so it is not duplicated.
    assert.equal(result.length, 3);
});

test('normalizeActiveTools: a default tool recognized by call name alone collapses into one entry', () => {
    const tools = useActiveTools();
    const result = tools.normalizeActiveTools([{ id: 'legacy_id', callName: 'tool_grep', enabled: true }]);
    assert.deepEqual(ids(result), ['tool_grep', 'tool_memory', 'tool_web']);
    assert.equal(result[0].enabled, true);
});

// ---- getEnabledActiveTools ----

test('getEnabledActiveTools: the untouched defaults are all disabled', () => {
    const tools = useActiveTools();
    assert.deepEqual(tools.getEnabledActiveTools(), []);
});

test('getEnabledActiveTools: returns only enabled tools and leaves the stored list normalized', () => {
    const tools = useActiveTools();
    tools.activeTools.value = [
        { ...createDefaultActiveTool(), enabled: true },
        { ...createDefaultGrepTool(), enabled: false }
    ];
    const enabled = tools.getEnabledActiveTools();
    assert.deepEqual(ids(enabled), ['tool_memory']);
    assert.deepEqual(ids(tools.activeTools.value), ['tool_memory', 'tool_grep', 'tool_web'], 'the web default is appended as a side effect');
});

test('getEnabledActiveTools: a tool without the enabled flag counts as enabled (legacy data)', () => {
    const tools = useActiveTools();
    tools.activeTools.value = [
        { id: 'legacy', callName: 'tool_legacy', name: 'Legacy' },
        { ...createDefaultWebTool(), enabled: false }
    ];
    assert.deepEqual(ids(tools.getEnabledActiveTools()), ['legacy']);
});

test('getEnabledActiveTools: tools dropped by normalization never come back', () => {
    const tools = useActiveTools();
    tools.activeTools.value = [{ id: 'tool_world', callName: 'tool_world', enabled: true }];
    assert.deepEqual(ids(tools.getEnabledActiveTools()), []);
});

// ---- wiring ----

test('app.mjs wires useActiveTools exactly once, at the original declaration site', () => {
    assert.ok(app.includes("import { useActiveTools } from '../composables/useActiveTools.mjs';"));
    assert.equal(app.split('useActiveTools(').length - 1, 1, 'useActiveTools() is called exactly once');
    const callAt = app.indexOf('} = useActiveTools();');
    const destructureAt = app.lastIndexOf('const {', callAt);
    const destructure = app.slice(destructureAt, callAt);
    for (const name of ['activeTools', 'showActiveToolSettings', 'editingActiveTool', 'normalizeActiveTools', 'getEnabledActiveTools']) {
        assert.match(destructure, new RegExp(`\\b${name}\\b`), `${name} is destructured from useActiveTools()`);
    }
    assert.ok(
        destructureAt > app.indexOf('const normalizeActiveToolAggressivenessSettings = '),
        'the call sits after normalizeActiveToolAggressivenessSettings'
    );
    assert.ok(callAt < app.indexOf('const normalizeMemorySettings = '), 'the call sits before normalizeMemorySettings');
});

test('app.mjs no longer declares the moved names itself', () => {
    for (const declaration of [
        'const activeTools = ref(',
        'const normalizeActiveTools =',
        'const getEnabledActiveTools =',
        'const showActiveToolSettings = ref(',
        'const editingActiveTool = reactive('
    ]) {
        assert.ok(!app.includes(declaration), `${declaration} … moved into useActiveTools`);
    }
});

test('app.mjs never references the moved names before the composable creates them', () => {
    const callAt = app.indexOf('} = useActiveTools();');
    const head = app.slice(0, callAt);
    for (const name of ['activeTools', 'showActiveToolSettings', 'editingActiveTool', 'normalizeActiveTools', 'getEnabledActiveTools']) {
        const firstUse = head.search(new RegExp(`\\b${name}\\b`));
        assert.ok(firstUse < 0 || firstUse > head.lastIndexOf('const {', callAt), `${name} is not used before useActiveTools() runs`);
    }
});

test('app.mjs still persists the tool list through the shared auto-save watch', () => {
    const watchAt = app.indexOf('watch([characters, settings, presets, regexScripts, globalRegexScripts, worldInfo, globalWorldInfo, globalUiTemplates, activeTools, user, recentGenerationTimes], () => {');
    assert.ok(watchAt > -1, 'activeTools is one of the auto-save watch sources');
    assert.match(app.slice(watchAt, watchAt + 400), /debouncedSave\(\)/);
});
