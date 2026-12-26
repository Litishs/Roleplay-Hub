// useUiTemplateMainModelUpdates — the main-model UI template update pipeline
// (arch slimming C9).
//
// Owns the prompt/parse/apply chain that lets the MAIN model return template
// updates inline in its reply: the <ui_template_updates> tag constants, the
// block stripper, the update instruction builder, the context-injection
// system prompt (sub-model mode) and the applier that lands the updates on
// the templates and the assistant message. The moved code is byte-identical
// to the app.mjs originals.
//
// Pattern contract (deps-injecting logic factory, see useMessageSender.mjs):
// - app.mjs folds the C7 library products (activeUiTemplates) and the C8
//   runtime products (buildUiTemplateStateAtTurn / attachUiTemplateBlocks
//   ToLastAssistant / saveGlobalUiTemplateRuntimeForCharacter) into domain
//   objects, and the pipeline wiring (mark / fail) into late-bound wrappers
//   (useUiTemplatePipeline is created later in setup); the domain objects are
//   destructured back to the original local names so the moved bodies stay
//   byte-identical.
// - The creation call replaces the old buildUiTemplateContextSystemPrompt
//   site, i.e. AFTER the C8 composable and getAssistantTurnAtIndex — the
//   applier consumes both. Everything else it needs is declared above.
// - Engine pure functions come from ui-template-engine.mjs; escapeXmlAttribute
//   and indentXmlText from utils.mjs.
// Contract locks: tests/composables-contract.test.mjs,
// tests/use-ui-template-main-model-updates.test.mjs.

import { escapeXmlAttribute, indentXmlText } from '../modules/utils.mjs';
import engine from '../modules/ui-template-engine.mjs';
const { parseUiTemplateUpdateJson, normalizeUiTemplateUpdateList, applyUiTemplateUpdateListToTemplate } = engine || {};

export function useUiTemplateMainModelUpdates(deps) {
    const {
        settings,
        library,
        chatHistory,
        getAssistantTurnAtIndex,
        runtime,
        pipeline,
        getLatestCompleteConversationTurn,
        saveData
    } = deps;
    const { activeUiTemplates } = library;
    const {
        attachUiTemplateBlocksToLastAssistant,
        buildUiTemplateStateAtTurn,
        saveGlobalUiTemplateRuntimeForCharacter
    } = runtime;
    const { mark: markUiTemplateStatus, fail: failUiTemplateAnalysis } = pipeline;

    const UI_TEMPLATE_UPDATES_OPEN_TAG = '<ui_template_updates>';
    const UI_TEMPLATE_UPDATES_CLOSE_TAG = '</ui_template_updates>';
    const UI_TEMPLATE_UPDATES_PATTERN = /<ui_template_updates\b[^>]*>([\s\S]*?)<\/ui_template_updates>/i;
    const UI_TEMPLATE_UPDATES_STRIP_PATTERN = /<ui_template_updates\b[^>]*>[\s\S]*?<\/ui_template_updates>/gi;
    const UI_TEMPLATE_UPDATES_OPEN_STRIP_PATTERN = /<ui_template_updates\b[^>]*>[\s\S]*$/i;

    const stripUiTemplateUpdateBlock = (text) => String(text || '')
        .replace(UI_TEMPLATE_UPDATES_STRIP_PATTERN, '')
        .replace(UI_TEMPLATE_UPDATES_OPEN_STRIP_PATTERN, '')
        .trimEnd();

    const buildMainModelUiTemplateUpdatePrompt = () => {
        if (!settings.uiTemplateEnabled || !settings.uiTemplateMainModelAnalysis) return '';
        const templates = activeUiTemplates.value;
        if (!templates.length) return '';

        const templatePayload = templates.map(template => ({
            id: template.id,
            name: template.name || 'UI模板',
            currentVariables: template.variableState || {},
            variableSchema: template.variableSchema || ''
        }));

        return [
            '[UI模板变量更新]',
            '你需要在正文结束后追加一个隐藏变量更新块。这个块只给前端读取，不属于正文，不要在正文中提到它。',
            '该块必须出现在最终正文的最末尾，不要写进思考过程（reasoning/CoT）里；不要用 markdown 围栏（```）包裹该块。',
            '格式必须严格如下：',
            UI_TEMPLATE_UPDATES_OPEN_TAG,
            '{"updates":[{"id":"模板id","variables":{"变量路径":"新值"},"reason":"简短原因"}]}',
            UI_TEMPLATE_UPDATES_CLOSE_TAG,
            '没有变量变化也必须输出：',
            `${UI_TEMPLATE_UPDATES_OPEN_TAG}{"updates":[]}${UI_TEMPLATE_UPDATES_CLOSE_TAG}`,
            '只更新下方模板已定义的变量；不要修改HTML；不要编造无关字段。',
            '变量值可以是文字、数字、对象或数组；数组字段可返回完整数组，也可用 "items.0.name" 这种路径更新单项。',
            '模板变量如下：',
            JSON.stringify(templatePayload, null, 2)
        ].join('\n');
    };

    const applyMainModelUiTemplateUpdates = (targetMessage, model = settings.model) => {
        if (!settings.uiTemplateEnabled || !settings.uiTemplateMainModelAnalysis || !targetMessage) {
            return { handled: false, changed: false };
        }
        attachUiTemplateBlocksToLastAssistant({ targetMessageId: targetMessage.id });

        const match = String(targetMessage.content || '').match(UI_TEMPLATE_UPDATES_PATTERN);
        if (!match) {
            markUiTemplateStatus('skipped', '主模型未返回变量块', 0, targetMessage.id || null);
            return { handled: false, changed: false, needsFallback: true };
        }

        targetMessage.content = stripUiTemplateUpdateBlock(targetMessage.content);

        let updates = [];
        try {
            updates = normalizeUiTemplateUpdateList(parseUiTemplateUpdateJson(match[1]));
        } catch (e) {
            failUiTemplateAnalysis('变量分析失败', targetMessage.id || null);
            console.warn('[UI模板] 主模型变量块解析失败:', e.message, match[1]);
            return { handled: true, changed: false, needsFallback: true };
        }

        if (!updates.length) {
            markUiTemplateStatus('skipped', '无变化', 0, targetMessage.id || null);
            return { handled: true, changed: false };
        }

        const targetMessageIndex = chatHistory.value.findIndex(msg => msg === targetMessage || (targetMessage.id && msg.id === targetMessage.id));
        const turn = targetMessageIndex >= 0 ? getAssistantTurnAtIndex(targetMessageIndex) : null;
        // eslint-disable-next-line no-unused-vars -- counted but never read, pending deletion (audit 2026-11-27 §7)
        let changedTemplateCount = 0;
        let changedFieldCount = 0;
        updates.forEach(update => {
            const targets = update?.id
                ? activeUiTemplates.value.filter(template => template.id === update.id)
                : (update?.name
                    ? activeUiTemplates.value.filter(template => template.name === update.name)
                    : (activeUiTemplates.value.length === 1 ? [activeUiTemplates.value[0]] : []));
            targets.forEach(template => {
                const result = applyUiTemplateUpdateListToTemplate(template, [update], { model, turn, source: 'main_model' });
                if (result.changed) {
                    changedTemplateCount++;
                    changedFieldCount += result.fieldCount;
                }
            });
        });

        attachUiTemplateBlocksToLastAssistant({ targetMessageId: targetMessage.id });

        if (changedFieldCount > 0) {
            saveGlobalUiTemplateRuntimeForCharacter();
            saveData({ saveMemories: false });
            markUiTemplateStatus('success', `更新 ${changedFieldCount} 项`, 0, targetMessage.id || null);
            return { handled: true, changed: true };
        }

        markUiTemplateStatus('skipped', '无变化', 0, targetMessage.id || null);
        return { handled: true, changed: false };
    };

    const UI_TEMPLATE_CONTEXT_OPEN_TAG = '<ui_template_state_context>';
    const UI_TEMPLATE_CONTEXT_CLOSE_TAG = '</ui_template_state_context>';

    const buildUiTemplateContextSystemPrompt = () => {
        if (!settings.uiTemplateEnabled || !settings.uiTemplateInjectContext || settings.uiTemplateMainModelAnalysis) return '';
        const turn = getLatestCompleteConversationTurn()?.turn;
        const referenceTurn = Number(turn) || 0;
        if (referenceTurn <= 0) return '';

        const sections = activeUiTemplates.value
            .map(template => {
                const state = buildUiTemplateStateAtTurn(template, referenceTurn);
                if (!state || Object.keys(state).length === 0) return null;
                const title = escapeXmlAttribute(template.name || template.id || 'UI模板');
                return [
                    `  <template_state name="${title}">`,
                    indentXmlText(JSON.stringify(state, null, 2), 4),
                    '  </template_state>'
                ].join('\n');
            })
            .filter(Boolean);

        if (!sections.length) return '';
        return [
            UI_TEMPLATE_CONTEXT_OPEN_TAG,
            '  <description>以下内容是给你参考当前剧情状态的 UI 模板变量快照，不是正文，也不要复述、改写或输出这些变量。请只用它理解角色状态、关系、地点和其他模板变量。</description>',
            ...sections,
            UI_TEMPLATE_CONTEXT_CLOSE_TAG
        ].join('\n');
    };

    return {
        stripUiTemplateUpdateBlock,
        buildMainModelUiTemplateUpdatePrompt,
        applyMainModelUiTemplateUpdates,
        buildUiTemplateContextSystemPrompt
    };
}
