// active-tools-scan — finding tool calls in model text and turning UI tool calls back into pipeline calls. Moved out of app.mjs setup() (architecture slimming B1b) and parameterized on the tools list: the originals read getEnabledActiveTools() themselves, these take the enabled tools as their last argument, so they are pure over what they are given. buildActiveToolResultPayload(contexts) wraps the stored result blocks for the prompt. promoteActiveToolCallsFromAssistant stays in app.mjs: it also drives the chatState handoff flag. The list-bound wrappers live in useActiveTools. resolveActiveToolForUi holds the one deliberate change (ruling 2026-12-19): the tool id decides before the call name. Locks: tests/active-tools-scan.test.mjs and tests/module-free-variables.test.mjs.

import {
    createDefaultActiveTool,
    getActiveToolCallLabels,
    getDefaultActiveToolDefinitions,
    normalizeActiveToolBaseCallName
} from './active-tools-definitions.mjs';
import { buildActiveToolCallMeta, getActiveToolDetectionText } from './active-tools-format.mjs';
import { cleanActiveToolCallReason, escapeRegexText, parseCot, stripCodeBlocksForToolDetection } from './utils.mjs';

export const findActiveToolCallsInText = (text, tools = []) => {
    const originalContent = String(text || '');
    if (!originalContent) return [];
    const mainContent = stripCodeBlocksForToolDetection(parseCot(originalContent).main);
    const calls = [];
    const seen = new Set();

    for (const tool of tools) {
        const labels = getActiveToolCallLabels(tool);
        const callForms = [
            { label: labels.add, mode: 'add' },
            { label: labels.cover, mode: 'cover' }
        ];
        for (const form of callForms) {
            const escapedName = escapeRegexText(form.label);
            const regex = new RegExp(`<\\s*${escapedName}\\s*:\\s*([\\s\\S]{1,30000}?)\\s*>`, 'gi');
            let match;
            while ((match = regex.exec(mainContent)) !== null) {
                const query = String(match[1] || '').trim();
                if (!query) continue;

                const meta = buildActiveToolCallMeta(originalContent, mainContent, match[0], match.index);
                const raw = meta.raw;
                const index = meta.index;
                const key = `${index}:${match.index}:${form.label}:${raw}`;
                if (seen.has(key)) continue;
                seen.add(key);

                calls.push({
                    tool,
                    mode: form.mode,
                    callLabel: form.label,
                    query,
                    raw,
                    toolRaw: meta.toolRaw,
                    reason: meta.reason,
                    index,
                    mainIndex: meta.mainIndex
                });
            }
        }
    }

    return calls.sort((a, b) => {
        const indexDiff = (a.index ?? 0) - (b.index ?? 0);
        if (indexDiff !== 0) return indexDiff;
        return (a.mainIndex ?? 0) - (b.mainIndex ?? 0);
    });
};

export const findActiveToolCallsInAssistantMessage = (message, tools = []) => findActiveToolCallsInText(getActiveToolDetectionText(message), tools);

export const findPendingActiveToolCallInText = (text, tools = []) => {
    const originalContent = String(text || '');
    if (!originalContent) return null;
    const mainContent = stripCodeBlocksForToolDetection(parseCot(originalContent).main);
    const candidates = [];

    for (const tool of tools) {
        const labels = getActiveToolCallLabels(tool);
        [
            { label: labels.add, mode: 'add' },
            { label: labels.cover, mode: 'cover' }
        ].forEach(form => {
            const escapedName = escapeRegexText(form.label);
            const regex = new RegExp(`<\\s*${escapedName}\\s*:\\s*([\\s\\S]*)$`, 'i');
            const match = mainContent.match(regex);
            if (!match) return;

            const meta = buildActiveToolCallMeta(originalContent, mainContent, match[0], mainContent.length - match[0].length);
            const raw = meta.raw;
            candidates.push({
                tool,
                mode: form.mode,
                callLabel: form.label,
                query: String(match[1] || '').trim(),
                raw,
                toolRaw: meta.toolRaw,
                reason: meta.reason,
                index: meta.index,
                mainIndex: meta.mainIndex,
                pending: true
            });
        });
    }

    return candidates.sort((a, b) => {
        const indexDiff = (a.index ?? 0) - (b.index ?? 0);
        if (indexDiff !== 0) return indexDiff;
        return (a.mainIndex ?? 0) - (b.mainIndex ?? 0);
    })[0] || null;
};

export const resolveActiveToolForUi = (toolUi, tools = []) => {
    const toolId = toolUi?.toolId;
    const ownCallName = toolUi?.baseCallName || toolUi?.callName;
    // An entry without any call name is looked up by the default base name —
    // unless it carries an id: the default ('tool_memory') used to answer for
    // every such id, an id match further down the list never got a chance.
    const baseCallName = normalizeActiveToolBaseCallName(ownCallName || 'tool_memory');
    const byId = (list) => (toolId ? list.find(tool => tool.id === toolId) : undefined);
    const byCallName = (list) => (ownCallName || !toolId
        ? list.find(tool => normalizeActiveToolBaseCallName(tool.callName) === baseCallName)
        : undefined);
    const enabledMatch = byId(tools) || byCallName(tools);
    if (enabledMatch) return enabledMatch;
    return byId(getDefaultActiveToolDefinitions()) || byCallName(getDefaultActiveToolDefinitions()) || createDefaultActiveTool();
};

export const buildActiveToolCallFromUi = (toolUi, tools = []) => {
    const tool = resolveActiveToolForUi(toolUi, tools);
    return {
        tool,
        mode: toolUi?.mode || 'add',
        callLabel: toolUi?.callName || getActiveToolCallLabels(tool).add,
        query: String(toolUi?.query || '').trim(),
        raw: toolUi?.raw || '',
        reason: cleanActiveToolCallReason(toolUi?.reason)
    };
};

export const buildActiveToolResultPayload = (contexts = []) => {
    const blocks = (contexts || []).filter(Boolean);
    if (blocks.length === 0) return '';
    return [
        '<active_tool_results>',
        '  <description>以下是本轮正文工具调用返回的记录，可能包含有效结果、空结果或错误。本段内容由系统插入最后一条用户消息结尾。追加调用会保留并追加旧记录，覆盖调用会替换旧记录；只有包含实际片段、网页等证据的记录才算检索成功。请把有效证据作为参考继续回答，不要复述工具调用标签。</description>',
        blocks.join('\n\n'),
        '</active_tool_results>'
    ].join('\n');
};
