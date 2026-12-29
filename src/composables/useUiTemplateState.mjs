// useUiTemplateState — UI template library state and CRUD (arch slimming C7).
//
// Owns the template library previously inlined in app.mjs setup(): the global
// template list, the editing dialog state, the settings-panel flag, the
// per-character ensure/normalize helpers, the merged read models
// (currentUiTemplates / activeUiTemplates) and the editor actions
// (create / edit / save / delete through the app's own confirm flow). The
// moved code is byte-identical to the app.mjs originals.
//
// Pattern contract (deps-injecting logic factory, see useMessageSender.mjs):
// - app.mjs passes currentCharacter and the editor-dialog flag
//   (showUiTemplateEditor lives in useUiState) plus late-bound wrappers for
//   saveData / showToast / confirmAction, which are declared later in
//   app.mjs's setup (C5 pattern); the wrappers only run from user actions.
// - The creation call stays at the old globalUiTemplates declaration site:
//   the auto-save watcher and saveData in app.mjs read globalUiTemplates at
//   setup time, so the composable must exist before them.
// - getUiTemplateListByScope stays private: only saveUiTemplate and
//   deleteUiTemplate consume it.
// - Engine pure functions come from ui-template-engine.mjs (same module the
//   runtime composables use); stringifyUiSchema from utils.mjs.
// Contract locks: tests/ui-template-shadow-contract.test.mjs,
// tests/composables-contract.test.mjs, tests/use-ui-template-state.test.mjs.

import { computed, reactive, ref } from 'vue';
import engine from '../modules/ui-template-engine.mjs';
import { stringifyUiSchema } from '../modules/utils.mjs';
import { snapshotForRecycle, confirmSnapshot } from '../modules/recycle-snapshot.mjs';

const {
    cloneUiObject,
    stripUiTemplateCodeFence,
    normalizeUiTemplate,
    stringifyUiTemplateValue,
    renderUiTemplateString,
    analyzeUiTemplateScriptRisk
} = engine || {};

export function useUiTemplateState(deps) {
    const {
        currentCharacter,
        showUiTemplateEditor,
        saveData,
        showToast,
        confirmAction
    } = deps;

    const globalUiTemplates = ref([]);

    const showUiTemplateSettings = ref(false);

    const editingUiTemplate = reactive({ id: undefined, data: {}, tab: 'history' });

    const uiTemplatePlacementOptions = [
        { value: 'top', label: '对话顶部' },
        { value: 'bottom', label: '对话底部' }
    ];

    const ensureCurrentUiTemplates = () => {
        if (!currentCharacter.value) return [];
        if (!Array.isArray(currentCharacter.value.uiTemplates)) currentCharacter.value.uiTemplates = [];
        if (currentCharacter.value.uiTemplates.some(template => template.scope !== 'character' || !template.id)) {
            currentCharacter.value.uiTemplates = currentCharacter.value.uiTemplates.map(template => normalizeUiTemplate({ ...template, scope: 'character' }));
        }
        return currentCharacter.value.uiTemplates;
    };

    const ensureGlobalUiTemplates = () => {
        if ((globalUiTemplates.value || []).some(template => template.scope !== 'global' || !template.id)) {
            globalUiTemplates.value = globalUiTemplates.value.map(template => normalizeUiTemplate({ ...template, scope: 'global' }));
        }
        return globalUiTemplates.value;
    };

    const getUiTemplateListByScope = (scope) => scope === 'global' ? ensureGlobalUiTemplates() : ensureCurrentUiTemplates();

    const currentUiTemplates = computed(() => [
        ...ensureGlobalUiTemplates(),
        ...ensureCurrentUiTemplates()
    ].map((template, index) => ({ template, index }))
        .sort((a, b) => (Number(b.template.order) || 0) - (Number(a.template.order) || 0) || a.index - b.index)
        .map(item => item.template));
    const activeUiTemplates = computed(() => currentUiTemplates.value.filter(t => t.enabled !== false));

    const formatUiTemplateChangeValue = (value) => {
        const text = stringifyUiTemplateValue(value);
        return text === '' ? '空' : text;
    };

    const renderUiTemplateHtml = (template) => {
        if (!template || !template.htmlTemplate) return '';
        const variables = template.variableState || {};
        return renderUiTemplateString(stripUiTemplateCodeFence(template.htmlTemplate), variables);
    };

    const handleUiTemplateClick = (event) => {
        const path = event.composedPath ? event.composedPath() : [event.target];
        const trigger = path.find(node => node?.getAttribute?.('data-slash')) || event.target?.closest?.('[data-slash]');
        if (!trigger) return;
        const command = trigger.getAttribute('data-slash');
        if (!command) return;
        event.preventDefault();
        event.stopPropagation();
        window.triggerSlash(command);
    };

    const renderEditingUiTemplatePreview = () => {
        let variableState = editingUiTemplate.data.previewVariableState || {};
        try {
            variableState = JSON.parse(editingUiTemplate.data.variableStateText || '{}');
        } catch (e) {
            // 预览里 JSON 写错时，先沿用打开弹窗时的变量，避免整个弹窗空掉。
        }
        return renderUiTemplateHtml({
            htmlTemplate: editingUiTemplate.data.htmlTemplate,
            variableState
        });
    };

    const createUiTemplate = () => {
        editingUiTemplate.id = undefined;
        editingUiTemplate.tab = 'edit';
        const data = normalizeUiTemplate({ scope: currentCharacter.value ? 'character' : 'global' });
        editingUiTemplate.data = {
            ...data,
            previewVariableState: cloneUiObject(data.initialVariableState || data.variableState),
            variableStateText: JSON.stringify(data.initialVariableState || data.variableState, null, 2),
            variableSchemaText: stringifyUiSchema(data.variableSchema)
        };
        showUiTemplateEditor.value = true;
    };

    const editUiTemplate = (index) => {
        const template = currentUiTemplates.value[index];
        if (!template) return;
        editingUiTemplate.id = template.id;
        editingUiTemplate.tab = 'history';
        const data = normalizeUiTemplate(JSON.parse(JSON.stringify(template)));
        editingUiTemplate.data = {
            ...data,
            previewVariableState: cloneUiObject(data.initialVariableState || data.variableState),
            variableStateText: JSON.stringify(data.initialVariableState || data.variableState || {}, null, 2),
            variableSchemaText: stringifyUiSchema(data.variableSchema)
        };
        showUiTemplateEditor.value = true;
    };

    const saveUiTemplate = () => {
        if (!currentCharacter.value && editingUiTemplate.data.scope !== 'global') return;
        let initialVariableState = {};
        try {
            initialVariableState = JSON.parse(editingUiTemplate.data.variableStateText || '{}');
        } catch (e) {
            showToast('变量 JSON 格式不正确', 'error');
            return;
        }
        let variableSchema = '';
        const schemaText = (editingUiTemplate.data.variableSchemaText || '').trim();
        if (schemaText) {
            try {
                variableSchema = JSON.parse(schemaText);
            } catch (e) {
                variableSchema = schemaText;
            }
        }
        const existingTemplate = editingUiTemplate.id !== undefined ? currentUiTemplates.value.find(template => template.id === editingUiTemplate.id) : null;
        const runtimeVariableState = existingTemplate ? cloneUiObject(existingTemplate.variableState || initialVariableState) : initialVariableState;
        const template = normalizeUiTemplate({
            ...editingUiTemplate.data,
            initialVariableState,
            variableState: runtimeVariableState,
            variableSchema
        });
        delete template.variableStateText;
        delete template.variableSchemaText;
        delete template.previewVariableState;
        if (editingUiTemplate.id !== undefined) {
            const oldScope = existingTemplate?.scope || 'character';
            const oldList = getUiTemplateListByScope(oldScope);
            const oldIndex = oldList.findIndex(item => item.id === editingUiTemplate.id);
            if (oldIndex !== -1) oldList.splice(oldIndex, 1);
        }
        const list = getUiTemplateListByScope(template.scope);
        const targetIndex = list.findIndex(item => item.id === template.id);
        if (targetIndex !== -1) {
            list[targetIndex] = template;
        } else {
            list.push(template);
        }
        showUiTemplateEditor.value = false;
        saveData();
        const scriptRisk = analyzeUiTemplateScriptRisk(template.htmlTemplate);
        showToast(
            scriptRisk.risky
                ? 'UI模板已保存（含可执行脚本，请确认来源可信）'
                : 'UI模板已保存',
            scriptRisk.risky ? 'warning' : 'success',
            4000
        );
    };

    const deleteUiTemplate = (index) => {
        // Index guard (2026-12-29 device finding): a stale or computed-from-
        // findIndex index of -1 would splice(-1, 1) away the last real
        // template with a null-head snapshot.
        if (!Number.isInteger(index) || index < 0 || index >= currentUiTemplates.value.length) return;
        confirmAction('确定要删除这个UI模板吗？将移入回收站，30 天内可恢复。', async () => {
            const template = currentUiTemplates.value[index];
            const capture = await snapshotForRecycle({
                kind: 'template',
                title: String(template?.name || 'UI 模板'),
                // Character-scope templates live in the card; the restore path
                // patches the roster card (uuid recorded alongside).
                head: template ? JSON.stringify({
                    container: template.scope === 'global' ? 'globalUiTemplates' : 'characterUiTemplates',
                    uuid: template.scope === 'global' ? null : String(currentCharacter?.value?.uuid || ''),
                    index,
                    item: JSON.parse(JSON.stringify(template))
                }) : null,
                scopes: [],
                keys: []
            });
            if (!capture.ok) {
                showToast('无法移入回收站，未删除', 'error');
                return;
            }
            const list = getUiTemplateListByScope(template?.scope);
            const targetIndex = list.findIndex(item => item.id === template?.id);
            if (targetIndex !== -1) list.splice(targetIndex, 1);
            saveData();
            showToast('UI模板已删除', 'success');
            confirmSnapshot(capture.id);
        });
    };

    const normalizeCharacterUiTemplates = (char) => {
        char.uiTemplates = Array.isArray(char.uiTemplates)
            ? char.uiTemplates.map(template => normalizeUiTemplate({ ...template, scope: 'character' }))
            : [];
    };

    return {
        globalUiTemplates,
        showUiTemplateSettings,
        editingUiTemplate,
        currentUiTemplates,
        activeUiTemplates,
        ensureCurrentUiTemplates,
        ensureGlobalUiTemplates,
        createUiTemplate,
        editUiTemplate,
        saveUiTemplate,
        deleteUiTemplate,
        renderEditingUiTemplatePreview,
        renderUiTemplateHtml,
        handleUiTemplateClick,
        normalizeCharacterUiTemplates,
        formatUiTemplateChangeValue,
        uiTemplatePlacementOptions
    };
}
