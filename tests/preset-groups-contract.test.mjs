// preset-groups contract — task 1 (default/custom preset groups + COT builder).
//
// Locks the task-1 contract by text assertions (AGENTS.md §2.2):
// - default-presets.mjs is aligned to upstream (去User中心化 present, COT static entry
//   removed) and exports DEFAULT_PRESET_DEFINITIONS_VERSION.
// - cot-builder.mjs exports the dynamic COT builder and is imported by app.mjs.
// - app.mjs seeds presets into groups (default + custom), migrates legacy presets,
//   force-syncs the default group on version bump, and exposes group management
//   (setActivePresetGroup / createPresetGroup / deletePresetGroup).
// - useMessageSender consumes only the enabled group's enabled presets (functional
//   presets stay active); saveData persists preset_groups + applied version.
// - PresetsPanel.vue renders groups as accordions with a group-level toggle.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), 'utf8').then(t => t.replace(/\r\n/g, '\n'));

const [presets, app, sender, loader, panel] = await Promise.all([
    read('src/modules/default-presets.mjs'),
    read('src/modules/app.mjs'),
    read('src/composables/useMessageSender.mjs'),
    read('src/composables/useDataLoader.mjs'),
    read('src/components/views/PresetsPanel.vue')
]);

test('default-presets.mjs aligns to upstream and exposes a definition version', () => {
    assert.ok(presets.includes('name: "去User中心化"'), '新增去User中心化预设');
    assert.ok(presets.includes('DEFAULT_PRESET_DEFINITIONS_VERSION = 1'), '定义版本常量存在');
    assert.match(presets, /export \{ DEFAULT_PRESET_DEFINITIONS, DEFAULT_PRESET_DEFINITIONS_VERSION \}/, '导出定义与版本');
    // COT 静态条目已移除，改由 cot-builder 动态生成
    assert.ok(!presets.includes('contentWithMemory'), '静态 COT contentWithMemory 已移除');
    assert.ok(!presets.includes('name: "COT"'), '静态 COT 条目已移除');
});

test('cot-builder.mjs exports the dynamic builder and is wired into app.mjs', () => {
    assert.ok(app.includes("import { buildCotPresetContent } from './cot-builder.mjs';"), 'app.mjs 导入 COT 构建器');
    assert.ok(app.includes("import { DEFAULT_PRESET_DEFINITIONS, DEFAULT_PRESET_DEFINITIONS_VERSION } from './default-presets.mjs';"), 'app.mjs 导入定义版本');
});

test('app.mjs seeds presets into groups and migrates legacy presets', () => {
    assert.ok(app.includes('const presetGroups = ref([]);'), '分组状态存在');
    assert.ok(app.includes('const presetDefinitionsVersionApplied = ref(null);'), '已应用版本状态存在');
    // 首次迁移：旧数据（无 group 字段）归入自定义组；旧内置预设默认关闭（D5.1）
    assert.match(app, /presets\.value\.some\(p => !p\.group\)/, '检测无分组旧数据');
    assert.ok(app.includes("return { ...p, group: 'custom', enabled: isLegacyBuiltin ? false : (p.enabled !== false) };"), '旧内置转自定义并默认关闭');
    // 双内置默认组：默认预设1（原内置集）+ 默认预设2（上游 STA1N 集，默认关闭）
    assert.ok(app.includes("presetGroups.value.unshift({ id: 'default', name: '默认预设1', builtin: true, enabled: true });"), '播种默认预设1组');
    assert.ok(app.includes("presetGroups.value.splice(Math.max(insertAt, 0), 0, { id: default2GroupId, name: '默认预设2', builtin: true, enabled: false });"), '播种默认预设2组（默认关闭）');
    assert.ok(app.includes("if (seededDefaultGroup && seededDefaultGroup.name !== '默认预设1') seededDefaultGroup.name = '默认预设1';"), '存量默认组改名 默认预设1');
    assert.ok(app.includes("import {\n    DEFAULT_PRESET_V2_DEFINITIONS,\n    DEFAULT_PRESET_V2_DEFINITIONS_VERSION,\n    buildCotPresetContentV2\n} from './default-presets-v2.mjs';"), 'app.mjs 导入默认预设2定义与v2构建器');
    assert.ok(app.includes('const presetDefinitionsV2VersionApplied = ref(null);'), '默认预设2已应用版本状态存在');
    assert.ok(app.includes('const deletedDefaultV2PresetNames = ref([]);'), '默认预设2删除墓碑状态存在');
    assert.ok(app.includes('presetDefinitionsV2VersionApplied.value = DEFAULT_PRESET_V2_DEFINITIONS_VERSION;'), '记录默认预设2已应用版本');
});

test('app.mjs force-syncs the default group on definition version bump', () => {
    assert.ok(app.includes('const versionChanged = presetDefinitionsVersionApplied.value !== DEFAULT_PRESET_DEFINITIONS_VERSION;'), '版本变化检测');
    assert.ok(app.includes('if (versionChanged) {'), '版本变化分支');
    assert.match(app, /presets\.value\.filter\(p => p\.group !== 'default' \|\| defNames\.has\(p\.name\) \|\| p\.systemManaged\)/, '移除已下架的默认组预设');
});

test('app.mjs syncs COT content dynamically and watches its drivers', () => {
    assert.ok(app.includes('const syncCotPresetContent = () => {'), 'COT 动态同步函数');
    // 双构建器：默认预设1 用 cot-builder（原协议），默认预设2 用 default-presets-v2（上游重构协议）
    assert.ok(app.includes("{ groupId: 'default', defs: presetDefinitions, buildCot: buildCotPresetContent }"), '默认预设1组绑定原COT构建器');
    assert.ok(app.includes('{ groupId: default2GroupId, defs: presetV2Definitions, buildCot: buildCotPresetContentV2 }'), '默认预设2组绑定上游重构COT构建器');
    assert.ok(app.includes('prefillPhase: index + 1,'), '破限预注入按 prefillPhase 联动');
    assert.ok(app.includes('], syncCotPresetContent);'), 'COT 内容随记忆/UI模板/模型 watch 重算');
    assert.ok(app.includes("() => presets.value.find(p => p.name === 'COT' && p.group === default2GroupId)?.enabled"), '默认预设2组 COT 开关也触发重算');
});

test('app.mjs exposes preset group management', () => {
    assert.ok(app.includes('const setActivePresetGroup = (groupId) => {'), '互斥启用分组');
    assert.ok(app.includes('const createPresetGroup = ({ name = \'\', seedFromDefault = false } = {}) => {'), '新建分组（含基于默认预设选项）');
    // 2026-12-06: single-group delete moved into PresetsPanel's batch delete
    // mode (top-bar trash, built-in group protected).
    assert.ok(!app.includes('const deletePresetGroup'), '单分组删除不再留在 app.mjs');
    assert.ok(panel.includes('if (group.builtin) return;'), '默认预设组不可删除（面板选择守卫）');
    assert.ok(app.includes('presetGroups, setActivePresetGroup, createPresetGroup,'), '分组状态与函数暴露给模板');
});

test('saveData persists preset_groups and the applied definition version', () => {
    // saveData 现在把全部全局 kv 键放进一次 setStoredMany 原子批量提交。
    const from = app.indexOf('const kvEntries = [');
    const to = app.indexOf('await setStoredMany(kvEntries);', from);
    const batch = app.slice(from, to);
    assert.ok(batch.includes("['preset_groups', presetGroups.value]"), '持久化 preset_groups');
    assert.ok(batch.includes("['preset_definitions_version', presetDefinitionsVersionApplied.value]"), '持久化已应用版本');
    assert.ok(batch.includes("['preset_definitions_v2_version', presetDefinitionsV2VersionApplied.value]"), '持久化默认预设2已应用版本');
    assert.ok(batch.includes("['deleted_default_v2_presets', deletedDefaultV2PresetNames.value]"), '持久化默认预设2删除墓碑');
});

test('useDataLoader restores preset_groups and the applied version', () => {
    assert.ok(loader.includes('presetGroups,'), '加载器接收 presetGroups 依赖');
    assert.ok(loader.includes('presetDefinitionsVersionApplied,'), '加载器接收版本依赖');
    assert.ok(loader.includes('presetDefinitionsV2VersionApplied,'), '加载器接收默认预设2版本依赖');
    assert.ok(loader.includes('deletedDefaultV2PresetNames,'), '加载器接收默认预设2墓碑依赖');
    assert.ok(loader.includes("getStoredValue('preset_groups')"), '读取 preset_groups');
    assert.ok(loader.includes("getStoredValue('preset_definitions_version')"), '读取已应用版本');
    assert.ok(loader.includes("getStoredValue('preset_definitions_v2_version')"), '读取默认预设2已应用版本');
    assert.ok(loader.includes("getStoredValue('deleted_default_v2_presets')"), '读取默认预设2删除墓碑');
    assert.ok(loader.includes("g.id === 'default' ? '默认预设1' : g.id === 'default2' ? '默认预设2' : g.id"), '内置分组名称兜底覆盖双默认组');
});

test('useMessageSender consumes only the enabled group\u2019s enabled presets', () => {
    // 2026-11-28 (audit #7): the grouped consumption moved into the assembly stage
    const assembly = readFileSync(new URL('../src/composables/send-pipeline/message-assembly.mjs', import.meta.url), 'utf8');
    assert.ok(sender.includes('presetGroups,'), '发送器接收分组依赖');
    assert.ok(sender.includes('buildBaseMessages({'), '发送器把组装交给阶段模块');
    assert.ok(sender.includes('presets,'), '发送器接收预设依赖');
    assert.ok(assembly.includes("const activeGroupId = presetGroups.value.find(g => g.enabled)?.id || 'default';"), '定位启用分组');
    // 双内置组后，功能预设（systemManaged/COT）优先取启用分组内同名条目，其余分组副本不重复注入
    assert.match(assembly, /const activeGroupPresetNames = new Set\(\s*presets\.value\.filter\(p => p\.group === activeGroupId\)\.map\(p => p\.name\)\s*\);/, '收集启用分组内预设名单');
    assert.match(assembly, /p\.group === activeGroupId\s*\|\| \(\(p\.systemManaged \|\| p\.name === 'COT'\) && !activeGroupPresetNames\.has\(p\.name\)\)/, '功能预设启用组优先、跨组去重回退');
});

test('PresetsPanel renders groups as accordions with a group-level toggle', () => {
    assert.ok(panel.includes('settings-accordion'), '手风琴容器');
    assert.ok(panel.includes('settings-accordion-trigger'), '手风琴触发器');
    // 2026-11: every group starts collapsed, including the builtin default
    // preset group (openGroupIds starts empty, expansion lives per session).
    assert.ok(panel.includes('const openGroupIds = ref(new Set())'), '分组默认全部收纳（含默认预设组）');
    assert.ok(panel.includes('settings-collapse'), '折叠面板');
    assert.ok(panel.includes('settings-toggle'), '组级滑块开关');
    assert.ok(panel.includes('setActivePresetGroup(group.id)'), '组级滑块调用互斥启用');
    // 2026-12-06: deletion moved to a top-bar batch mode (trash rightmost,
    // cancel + confirm with count badge); the in-header delete button -
    // which got crushed to an ellipsis by the summary max-width clamp - is gone.
    assert.ok(panel.includes('@click="enterGroupDeleteMode"'), '顶栏进入删除模式');
    assert.ok(panel.includes('@click="confirmGroupDelete"'), '顶栏确认删除');
    assert.ok(panel.includes('@click="exitGroupDeleteMode"'), '顶栏取消删除');
    assert.ok(!panel.includes('deletePresetGroup(group.id)'), '组头不再有内联删除键');
    assert.ok(panel.includes('默认预设组不可删除'), '默认组删除保护提示');
    // 选择圈自己接管点击（带扩热区）：上一版依赖圈右侧的行空隙，
    // 触摸目标与视觉错位（2026-12-06 真机反馈）。
    assert.ok(panel.includes('@click.stop="toggleGroupDeleteSelection(group)"'), '选择圈自接点击');
    assert.ok(panel.includes('hit-expand [--hit-out:-6px] w-6 h-6 rounded-full'), '选择圈扩热区');
    assert.ok(panel.includes('createPresetGroup?.({ name: newGroupName.value, seedFromDefault: newGroupSeed.value === \'default\' })'), '新建分组支持基于默认预设/空白分组');
    assert.ok(panel.includes('group.builtin'), '内置标记');
});

test('PresetsPanel top bar is group-level and uses white buttons', () => {
    // 顶栏改为分组级操作：导出预设（弹窗选择）/ 导入分组 / 新建分组（白色 settings-icon-button）
    assert.ok(panel.includes('showPresetExportModal = true'), '顶栏打开导出预设弹窗');
    assert.ok(panel.includes('PresetExportModal'), '导出预设弹窗组件已接线');
    assert.ok(panel.includes('importPresetGroups'), '顶栏导入分组');
    assert.ok(panel.includes('openCreateGroupModal'), '顶栏新建分组');
    assert.ok(panel.includes('title="导出预设"'), '导出预设按钮');
    assert.ok(panel.includes('title="导入分组"'), '导入分组按钮');
    assert.ok(panel.includes('title="新建分组"'), '新建分组按钮');
    // 分组级导入导出不应再走单条目勾选导出/数组导入
    assert.ok(!panel.includes("openExportModal('presets')"), '不再使用单条目导出弹窗');
    assert.ok(!panel.includes('@change="importPresets"'), '不再使用单条目数组导入');
});

test('PresetsPanel keeps the in-group create button; the editor owns edit/delete', async () => {
    // 展开分组后组内新建预设（蓝色 settings-create-button）留在分组体；条目
    // 编辑/删除自条目列表重设计 A（2026-12-31）起由编辑弹窗承接——行内只留
    // 钻入与开关，删除先关弹窗再走回收站确认。
    assert.ok(panel.includes('createPreset(group.id)'), '组内新建预设传入当前分组');
    assert.ok(panel.includes('settings-create-button'), '组内新建预设为蓝色按钮');
    assert.ok(panel.includes('@open="editPreset(item.index)"'), '条目行点击进入编辑');
    const presetEditor = await read('src/components/worldinfo/PresetEditorModal.vue');
    assert.ok(presetEditor.includes('deleteEditingPreset'), '编辑弹窗承接删除');
    assert.match(presetEditor, /app\.deletePreset\?\.\(id\)/, '删除走既有回收站删除器');
});

test('PresetsPanel create-group modal uses the app overlay pattern (not daisyUI dialog)', () => {
    // 修复：新建分组弹窗用应用自带 fixed overlay 模态，而非 dialog+daisyUI
    assert.ok(panel.includes('class="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4"'), 'fixed overlay 模态容器');
    assert.ok(panel.includes('modal-primary-button'), '模态主按钮样式');
    assert.ok(panel.includes('showCreateGroupModal = false'), '关闭弹窗');
    assert.ok(!panel.includes('<dialog'), '不再使用 dialog 元素');
});

test('app.mjs createPreset accepts a target group', () => {
    assert.ok(app.includes("const createPreset = (groupId) => {"), 'createPreset 接收分组参数');
    assert.ok(app.includes("group: groupId || 'default'"), '新预设归属指定分组');
});

test('app.mjs exports/imports preset groups via the preset-export module', () => {
    // 2026-12-04: 全量导出升级为「弹窗勾选 + 多格式」——纯 payload 构建移入
    // src/modules/preset-export.mjs，app.mjs 只负责编排（下载/Toast）。
    assert.ok(app.includes("from './preset-export.mjs';"), 'app.mjs 导入 preset-export 模块');
    assert.ok(app.includes('const exportPresetsSelection = async (selectedIndices, format = \'groups\') => {'), '按勾选+格式导出函数');
    assert.ok(app.includes("const importPresetGroups = (event) => readJsonFileInput(event, (data, fileName) => {"), '导入分组函数（透传文件名）');
    assert.ok(app.includes('if (data?.type !== PRESET_GROUP_EXPORT_TYPE && isSillyTavernPresetFile(data)) {'), '酒馆预设文件转换为单分组结构');
    assert.ok(app.includes('exportPresetsSelection, importPresetGroups,'), '分组导出/导入暴露给模板');
});

test('per-preset importPresets stays removed (dead path after export-modal rework)', async () => {
    // 2026-12-05 批 A2：预设改走分组级 importPresetGroups / 弹窗导出后，
    // useDataIO 的单条目 importPresets 路径无人消费，已删除并锁缺席防回涨。
    const dataIO = await read('src/composables/useDataIO.mjs');
    assert.ok(!dataIO.includes('importPresets'), 'useDataIO 不再含 importPresets');
    assert.ok(!app.includes('importPresets'), 'app.mjs 不再解构/暴露 importPresets');
    assert.ok(dataIO.includes("exportType = ref(null); // 'regex', 'worldinfo', 'uitemplates'"), '导出弹窗合法类型注释已收敛');
});


test('per-group sort entry lives in each group body (entry-list redesign A R2, 2026-12-31)', () => {
    // The 2026-12-06 dual path (mobile ▲▼ adjacent swap + desktop-only
    // per-group Sortable) is replaced by one explicit mode. R2 moves the
    // entry into every group body: a single top-bar toggle was ambiguous
    // with multiple groups (it read as "sorts the first group", unrelated
    // to the enabled one). Each group's action row now carries its own sort
    // key next to an icon-only create button; sorting acts on that group
    // only. The engine is pointer-list-sortable.mjs (mouse + touch alike).
    assert.ok(!app.includes("presets: ['presets-list'"), 'app.mjs 不再为预设绑旧扁平列表 Sortable');
    assert.ok(!app.includes("worldinfo: ['worldinfo-list'"), 'worldinfo 也不再走 flat-list-sortable（排序模式自理）');
    assert.ok(app.includes("regex: ['regex-list', regexScripts]"), '正则保留扁平容器接线');
    assert.match(panel, /:id="'preset-items-' \+ group\.id"/, '每分组可排序容器');
    // 旧双轨接线不得回来：▲▼ 相邻交换、面板自建 Sortable、视口判断。
    assert.doesNotMatch(panel, /movePresetWithinGroup|new Sortable\(|matchMedia\(|dataset\.rphSortable/, '旧 ▲▼/Sortable/视口双轨缺席');
    assert.doesNotMatch(panel, /^import Sortable from /m, '面板不再直接依赖 Sortable');
    // 顶栏全局排序入口拆除（R2）。
    assert.ok(!panel.includes('hasSortablePresetItems'), '顶栏排序守卫已移除');
    assert.ok(!panel.includes('title="调整顺序"'), '顶栏排序按钮 title 缺席');
    // 组体动作行：排序键 + 纯图标新建，右对齐并肩；单条目组无排序键。
    assert.match(panel, /@click="enterPresetSortMode\(group\.id\)"/, '组体排序入口传组 id');
    assert.match(panel, /title="调整本组顺序"/, '组体排序按钮 title');
    assert.match(panel, /v-if="group\.presets\.length > 1"/, '单条目组不显示排序键');
    assert.match(panel, /justify-end gap-2 mb-3/, '动作行右对齐');
    assert.match(panel, /settings-create-button inline-flex items-center p-2\.5/, '新建预设纯图标（蓝色 accent 保留）');
    assert.ok(!/在该分组新建预设">\s*<svg[\s\S]*?<\/svg>\s*新建预设\s*<\/button>/.test(panel), '新建按钮无文字残留');
    // 排序模式按组作用；「完成」退出；手风琴全程锁定。
    assert.match(panel, /:sort-mode="presetSortGroupId === group\.id"/, '排序态只作用于所在组');
    assert.match(panel, /@click="presetSortGroupId = null"/, '顶栏「完成」退出排序模式');
    assert.match(panel, /if \(presetSortGroupId\.value\) return;/, '排序模式锁定手风琴');
    // 组头右侧三态：排序模式既无组级开关也无删除选择圈（旧 v-if/v-else 配对
    // 让排序模式落进选择圈分支，组头出现无意义的可点圆圈）。
    assert.match(panel, /v-else-if="groupDeleteMode"/, '选择圈只在删除分组模式渲染');
    // 拖拽引擎只绑定激活组容器，提交按组粒度。
    assert.match(panel, /createPointerListSortable\(\{/, '指针拖拽引擎接线');
    assert.match(panel, /onReorder: \(fromPos, toPos\) => reorderPresetInGroup\(groupId, fromPos, toPos\)/, '按组粒度重排');
    assert.match(panel, /const container = document\.getElementById\('preset-items-' \+ groupId\);/, '只绑定激活组容器');
});

test('regex keeps the ▲▼/handle pattern; world-info joins the sort mode (2026-12-31)', async () => {
    // 2026-12-09 的对齐测试分裂：正则面板维持原样（▲▼ 移动端 + 桌面把手，
    // flat-list-sortable 绑定）；世界书与预设一起进入显式排序模式（条目列表
    // 重设计 A）——▲▼ 与桌面把手全部拆除，排序统一走 pointer-list-sortable。
    const regexPanel = await read('src/components/views/RegexPanel.vue');
    const worldPanel = await read('src/components/views/WorldInfoPanel.vue');

    // 正则：2026-12-09 模式原样保留。
    for (const [tpl, move, listRef] of [
        [regexPanel, 'moveRegexScript', 'regexScripts']
    ]) {
        assert.ok(tpl.includes(`@click.stop="${move}(index, -1)"`), '上移按钮接线');
        assert.ok(tpl.includes(`@click.stop="${move}(index, 1)"`), '下移按钮接线');
        assert.match(tpl, /hit-expand \[--hit-out:-4px\][^\n]*md:hidden" title="上移"/, '上移按钮移动端可见+扩热区');
        assert.match(tpl, /hit-expand \[--hit-out:-4px\][^\n]*md:hidden" title="下移"/, '下移按钮移动端可见+扩热区');
        assert.ok(tpl.includes(':disabled="index === 0"'), '首条禁用上移');
        assert.ok(tpl.includes(`:disabled="index === ${listRef}.length - 1"`), '末条禁用下移');
        assert.ok(tpl.includes('cursor-move hidden md:block'), '拖拽把手仅桌面显示');
    }

    // 世界书：▲▼/把手/management 卡片接线全部拆除，改排序模式 + 共享行组件。
    assert.doesNotMatch(worldPanel, /moveWorldInfoEntry|cursor-move|management-item-card|item-action-button/, '旧条目卡接线与 ▲▼ 缺席');
    assert.match(worldPanel, /worldInfoSortMode/, '排序模式状态');
    assert.match(worldPanel, /@click="worldInfoSortMode = false"/, '顶栏「完成」退出排序模式');
    assert.match(worldPanel, /createPointerListSortable\(\{/, '指针拖拽引擎接线');
    assert.match(worldPanel, /id="worldinfo-list"/, '列表容器 id 保留');
    assert.match(worldPanel, /EntryListRow from "\.\.\/common\/EntryListRow\.vue"/, '共享行组件（与预设同款）');
    // app.mjs：仅正则保留移动函数与扁平绑定。
    assert.ok(!app.includes('moveWorldInfoEntry'), '世界书 ▲▼ 移动函数已拆除');

    // 扁平列表的拖拽接线住在 flat-list-sortable.mjs（2026-12-20 从 app.mjs 搬出，
    // 同时修掉「正则页首访不绑定」）：桌面-only 守卫 + 防重复绑定在模块里，app.mjs
    // 只在视图切换时调用它；扁平相邻交换函数留在 app.mjs 并暴露
    // （640px 视口查询收进 utils.isDragSortViewport 单源，app.mjs 不出现 matchMedia）
    const utils = await read('src/modules/utils.mjs');
    const flatSortable = await read('src/modules/flat-list-sortable.mjs');
    assert.ok(flatSortable.includes('desktopOnly = isDragSortViewport') && flatSortable.includes('if (!desktopOnly()) return;'), '拖拽仅桌面初始化');
    assert.match(utils, /export const isDragSortViewport = \(\) => typeof window !== 'undefined' && window\.matchMedia\('\(min-width: 640px\)'\)\.matches;/, '视口查询单源在 utils');
    assert.doesNotMatch(app, /matchMedia\(/, 'app.mjs 零散 matchMedia 禁令（motion 单例契约）');
    assert.match(flatSortable, /element\.dataset\.rphSortable === '1'/, '容器防重复绑定');
    assert.ok(app.includes('if (sortable) bindFlatListSortable({ elementId: sortable[0], items: sortable[1], save: saveData });'), '视图切换时经模块绑定');
    // 首访修复（2026-12-20）：正则面板是异步组件，首访时代码块还没到；绑定必须等
    // 列表进入文档，而不是在 nextTick 里取一次元素就放弃
    assert.match(flatSortable, /^import \{ whenElementAppears \} from '\.\/when-element-appears\.mjs';$/m, '绑定等列表出现');
    assert.match(flatSortable, /whenElementAppears\(elementId, \(element\) => \{/);
    assert.doesNotMatch(flatSortable, /nextTick|getElementById/, '一次性取元素的写法不得回来');
    assert.match(app, /const moveFlatListItem = \(list, index, delta\) => \{/, '扁平列表相邻交换');
    assert.ok(app.includes('const moveRegexScript = (index, delta) => moveFlatListItem(regexScripts, index, delta);'), '正则移动函数');
    assert.ok(app.includes('moveRegexScript,'), '正则移动函数暴露给模板');

    // 顶栏新建按钮对齐预设页（中性图标块）
    for (const [tpl, title] of [
        [regexPanel, '新建脚本'],
        [worldPanel, '新建条目'],
        [await read('src/components/views/UiTemplatePanel.vue'), '新建模板']
    ]) {
        assert.ok(tpl.includes(`class="settings-icon-button" title="${title}"`), '顶栏新建为中性按钮');
        assert.ok(!tpl.includes('settings-create-button'), '无蓝色新建按钮残留');
    }
    assert.ok(panel.includes('settings-create-button'), '预设组内新建仍为蓝色（蓝色仅保留在那里）');
});
