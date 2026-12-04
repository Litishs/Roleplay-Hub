// preset-export contract — selection-based export + SillyTavern (酒馆) interop
// (2026-12-04). Pure module, imported and exercised directly (AGENTS.md §2.2).
//
// Locked behavior:
// - buildPresetGroupExportPayload: subset selection keeps only touched groups,
//   flat preset order, and the rp-hub-preset-groups type marker; full selection
//   reproduces the legacy full export.
// - buildSillyTavernPresetPayload: ST chat-completion schema — standard marker
//   prompts around content prompts (import-N identifiers), enabled flags from
//   presets, dual prompt_order (100000/100001), group-major ordering.
// - buildPresetMarkdown: group headings, role labels, fence escalation for
//   backticks in content.
// - convertSillyTavernPresetToGroups: prompt_order (100001 preferred) drives
//   order + enabled, markers skipped, no-order fallback, single-group shape
//   the existing group-import chain can rebuild.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    PRESET_GROUP_EXPORT_TYPE,
    buildPresetGroupExportPayload,
    buildSillyTavernPresetPayload,
    buildPresetMarkdown,
    isSillyTavernPresetFile,
    convertSillyTavernPresetToGroups,
    getSingleSelectedGroupName,
    sanitizeFileBaseName
} from '../src/modules/preset-export.mjs';

const GROUPS = [
    { id: 'default', name: '默认预设1', builtin: true, enabled: true },
    { id: 'group_a', name: '我的分组', builtin: false, enabled: false },
];
const PRESETS = [
    { name: '主提示词', content: 'A', role: 'system', enabled: true, group: 'default' },
    { name: '文风', content: 'B', role: 'system', enabled: false, group: 'default' },
    { name: '旁白注入', content: 'C', role: 'user', enabled: true, group: 'group_a' },
    { name: 'AI 范例', content: 'D', role: 'assistant', enabled: true, group: 'group_a' },
];

test('group payload exports the selection only, flat order preserved', () => {
    const payload = buildPresetGroupExportPayload(GROUPS, PRESETS, [1, 3]);
    assert.equal(payload.type, PRESET_GROUP_EXPORT_TYPE);
    assert.equal(payload.type, 'rp-hub-preset-groups');
    assert.deepEqual(payload.presets.map(p => p.name), ['文风', 'AI 范例'], '只导出勾选条目且保持原顺序');
    assert.deepEqual(payload.groups.map(g => g.id), ['default', 'group_a'], '只保留被勾选条目涉及的分组');
    // presets carry their group assignment so the import chain can rebuild
    assert.equal(payload.presets[0].group, 'default');
    assert.equal(payload.presets[1].group, 'group_a');
});

test('group payload with full selection matches the legacy full export', () => {
    const payload = buildPresetGroupExportPayload(GROUPS, PRESETS, [0, 1, 2, 3]);
    assert.equal(payload.groups.length, 2);
    assert.equal(payload.presets.length, 4);
    assert.deepEqual(payload.groups.map(g => ({ ...g })), GROUPS.map(g => ({ ...g })));
});

test('getSingleSelectedGroupName resolves only when one group is covered', () => {
    assert.equal(getSingleSelectedGroupName(GROUPS, PRESETS, [2, 3]), '我的分组');
    assert.equal(getSingleSelectedGroupName(GROUPS, PRESETS, [0]), '默认预设1');
    assert.equal(getSingleSelectedGroupName(GROUPS, PRESETS, [0, 2]), '', '跨分组为空');
    assert.equal(getSingleSelectedGroupName(GROUPS, PRESETS, []), '', '空选择为空');
});

test('sillytavern payload wraps selection with standard markers and dual prompt_order', () => {
    const st = buildSillyTavernPresetPayload(GROUPS, PRESETS, [1, 3]);
    const identifiers = st.prompts.map(p => p.identifier);
    assert.ok(identifiers.includes('chatHistory'), '含 chatHistory 插入点');
    assert.ok(identifiers.includes('worldInfoBefore') && identifiers.includes('worldInfoAfter'), '含世界书插入点');
    assert.ok(identifiers.includes('charDescription') && identifiers.includes('personaDescription'), '含角色卡插入点');
    const contentPrompts = st.prompts.filter(p => !p.marker);
    assert.deepEqual(contentPrompts.map(p => p.content), ['B', 'D'], '按分组序+组内序输出内容提示词');
    assert.deepEqual(contentPrompts.map(p => p.identifier), ['import-0', 'import-1'], 'ST 导入标识约定');
    assert.equal(contentPrompts[0].name, '文风');
    assert.equal(contentPrompts[0].role, 'system');
    assert.equal(contentPrompts[1].role, 'assistant');
    assert.equal(st.prompt_order.length, 2);
    assert.deepEqual(st.prompt_order.map(o => o.character_id), [100000, 100001], '全局+默认角色双 order');
    const order = st.prompt_order[0].order;
    const byId = new Map(st.prompts.map(p => [p.identifier, p]));
    assert.equal(order.find(e => e.identifier === 'import-0').enabled, false, '未启用预设映射为 enabled:false');
    assert.equal(order.find(e => e.identifier === 'import-1').enabled, true);
    assert.equal(order[order.length - 1].identifier, 'chatHistory', 'chatHistory 排在最后');
    assert.ok(byId.get('chatHistory').marker === true, 'marker 标记');
    // order entries 引用的 identifier 必须都能在 prompts 中找到（ST 端自洽）
    order.forEach(entry => assert.ok(byId.has(entry.identifier), `order 引用 ${entry.identifier} 存在`));
});

test('sillytavern payload normalizes unknown roles to system', () => {
    const st = buildSillyTavernPresetPayload(GROUPS, [{ name: 'X', content: 'Y', role: 'weird' }], [0]);
    assert.equal(st.prompts.find(p => !p.marker).role, 'system');
});

test('markdown export lists groups, roles and contents with fence escalation', () => {
    const md = buildPresetMarkdown(GROUPS, [
        ...PRESETS,
        { name: '含反引号', content: 'code ``` fence', role: 'system', enabled: true, group: 'group_a' }
    ], [0, 1, 2, 4]);
    assert.ok(md.includes('## 默认预设1'), '分组标题');
    assert.ok(md.includes('### 主提示词'), '预设标题');
    assert.ok(md.includes('角色：系统') && md.includes('角色：User'), '角色标签');
    assert.ok(md.includes('启用：否'), '停用状态可见');
    assert.ok(md.includes('\n````\ncode ``` fence\n````'), '内容含三反引号时围栏升级为四');
});

test('isSillyTavernPresetFile detects ST files and rejects app formats', () => {
    assert.equal(isSillyTavernPresetFile({ prompts: [{ identifier: 'main', content: 'x' }] }), true);
    assert.equal(isSillyTavernPresetFile({ prompts: [] }), false);
    assert.equal(isSillyTavernPresetFile({ type: PRESET_GROUP_EXPORT_TYPE, groups: [], presets: [] }), false, '本应用分组文件');
    assert.equal(isSillyTavernPresetFile([{ name: 'x', content: 'y' }]), false, '旧版纯数组文件');
    assert.equal(isSillyTavernPresetFile(null), false);
});

test('convert follows prompt_order (100001 preferred) with enabled flags and skips markers', () => {
    const converted = convertSillyTavernPresetToGroups({
        prompts: [
            { identifier: 'main', name: '破限', role: 'system', content: 'MAIN' },
            { identifier: 'chatHistory', name: 'Chat History', marker: true },
            { identifier: 'style', name: '文风', role: 'system', content: 'STYLE' },
            { identifier: 'nudge', name: '轻推', role: 'user', content: 'NUDGE' },
            { identifier: 'empty', name: '空', role: 'system', content: ' ' },
        ],
        prompt_order: [
            { character_id: 100000, order: [{ identifier: 'main', enabled: true }, { identifier: 'nudge', enabled: true }, { identifier: 'chatHistory', enabled: true }] },
            { character_id: 100001, order: [{ identifier: 'main', enabled: true }, { identifier: 'style', enabled: false }, { identifier: 'chatHistory', enabled: true }] },
        ]
    }, '测试预设');
    assert.equal(converted.type, PRESET_GROUP_EXPORT_TYPE);
    assert.equal(converted.groups.length, 1, '转换为单分组结构');
    assert.equal(converted.groups[0].name, '测试预设', '分组名取自入参（调用方传文件名）');
    assert.equal(converted.groups[0].builtin, false);
    // 100001 order wins: main → style(disabled); nudge 缺席被补在末尾；marker/空白内容被剔除
    assert.deepEqual(converted.presets.map(p => p.content), ['MAIN', 'STYLE', 'NUDGE']);
    assert.deepEqual(converted.presets.map(p => p.enabled), [true, false, true]);
    assert.deepEqual(converted.presets.map(p => p.role), ['system', 'system', 'user']);
    assert.ok(converted.presets.every(p => p.group === converted.groups[0].id), '预设归属新分组');
});

test('convert falls back to prompts array order when prompt_order is absent', () => {
    const converted = convertSillyTavernPresetToGroups({
        prompts: [
            { identifier: 'a', name: 'A', role: 'system', content: 'A' },
            { identifier: 'chatHistory', marker: true, content: '' },
            { identifier: 'b', name: 'B', role: 'user', content: 'B' },
        ]
    }, '无序');
    assert.deepEqual(converted.presets.map(p => p.content), ['A', 'B']);
    assert.deepEqual(converted.presets.map(p => p.enabled), [true, true], '无 order 时默认全部启用');
});

test('convert defaults name/role and drops empty-content prompts', () => {
    const converted = convertSillyTavernPresetToGroups({
        prompts: [
            { identifier: 'x1', content: 'X' },  // no name / no role
            { identifier: 'x2', name: '空内容', content: '' },
        ]
    });
    assert.equal(converted.presets.length, 1);
    assert.equal(converted.presets[0].name, 'x1', '无名回退到 identifier');
    assert.equal(converted.presets[0].role, 'system', '未知角色回退 system');
});

test('sanitizeFileBaseName strips path-illegal characters', () => {
    assert.equal(sanitizeFileBaseName('a/b\\c:d*e?f"g<h>i|j'), 'a b c d e f g h i j');
    assert.equal(sanitizeFileBaseName('  spaced  name '), 'spaced name');
    assert.equal(sanitizeFileBaseName('trailing... '), 'trailing');
    assert.equal(sanitizeFileBaseName(''), '');
    assert.ok(sanitizeFileBaseName('x'.repeat(100)).length <= 60, '超长截断');
});
