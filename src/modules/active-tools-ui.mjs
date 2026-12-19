// active-tools-ui — the UI model of a tool call (createActiveToolUi) and attaching or upserting calls on an assistant message. Moved verbatim out of app.mjs setup() (architecture slimming B1a); pure over the objects it is given (it mutates the message passed in, as before). The cancelled-call pair at the end was added on 2026-12-19. Sits above active-tools-format, which holds the UI group key. Locks: tests/active-tools-ui.test.mjs and tests/module-free-variables.test.mjs.

import { ACTIVE_TOOL_DEFAULT_RESULT_COUNT, ACTIVE_TOOL_MEMORY_TYPE } from './active-tools-definitions.mjs';
import { getPendingToolCallQueryPreview } from './active-tools-format.mjs';
import { cleanActiveToolCallReason, generateUUID, stripActiveToolCallsFromAssistant } from './utils.mjs';

export const createActiveToolUi = (toolCall, initialStatus = 'queued') => ({
    id: generateUUID(),
    toolId: toolCall.tool?.id || '',
    toolType: toolCall.tool?.type || ACTIVE_TOOL_MEMORY_TYPE,
    toolResultCount: toolCall.tool?.resultCount || ACTIVE_TOOL_DEFAULT_RESULT_COUNT,
    name: toolCall.tool?.name || '记忆账本主动检索',
    callName: toolCall.callLabel || toolCall.tool?.callName || 'tool_memory_add',
    baseCallName: toolCall.tool?.callName || 'tool_memory',
    mode: toolCall.mode || 'add',
    query: toolCall.query || '',
    raw: toolCall.raw,
    reason: cleanActiveToolCallReason(toolCall.reason),
    status: initialStatus,
    isOpen: false,
    reasoning: '',
    isReasoningOpen: false,
    resultCount: 0,
    resultText: '',
    error: ''
});

/**
 * @param {any} message
 * @param {any[]} toolCalls
 * @returns {any[]}
 */
export const appendActiveToolCallsToAssistant = (message, toolCalls) => {
    if (!message || !Array.isArray(toolCalls) || toolCalls.length === 0) return [];
    if (!Array.isArray(message.toolCalls)) message.toolCalls = [];

    const toolUis = [];
    toolCalls.forEach((toolCall, index) => {
        const pendingUiId = message._activeToolPendingUiId;
        const pendingIndex = index === 0 && pendingUiId
            ? message.toolCalls.findIndex(item => item?.id === pendingUiId && item.status === 'receiving')
            : -1;
        const nextUi = createActiveToolUi(toolCall);
        if (pendingIndex >= 0) {
            const previousUi = message.toolCalls[pendingIndex];
            nextUi.id = previousUi.id;
            nextUi.isOpen = previousUi.isOpen;
            nextUi.reason = nextUi.reason || previousUi.reason || '';
            nextUi.reasoning = previousUi.reasoning || nextUi.reasoning;
            nextUi.isReasoningOpen = previousUi.isReasoningOpen;
            message.toolCalls.splice(pendingIndex, 1, nextUi);
            delete message._activeToolPendingUiId;
        } else {
            message.toolCalls.push(nextUi);
        }
        toolUis.push(nextUi);
    });
    message.skipReveal = true;
    return toolUis;
};

export const upsertPendingActiveToolCallToAssistant = (message, toolCall) => {
    if (!message || !toolCall) return null;
    if (!Array.isArray(message.toolCalls)) message.toolCalls = [];
    let toolUi = message._activeToolPendingUiId
        ? message.toolCalls.find(item => item?.id === message._activeToolPendingUiId && item.status === 'receiving')
        : null;
    if (!toolUi) {
        toolUi = createActiveToolUi(toolCall, 'receiving');
        message.toolCalls.push(toolUi);
        message._activeToolPendingUiId = toolUi.id;
    }
    toolUi.toolId = toolCall.tool?.id || toolUi.toolId || '';
    toolUi.toolType = toolCall.tool?.type || toolUi.toolType || ACTIVE_TOOL_MEMORY_TYPE;
    toolUi.name = toolCall.tool?.name || toolUi.name || '工具';
    toolUi.callName = toolCall.callLabel || toolUi.callName || 'tool_memory_add';
    toolUi.baseCallName = toolCall.tool?.callName || toolUi.baseCallName || 'tool_memory';
    toolUi.mode = toolCall.mode || toolUi.mode || 'add';
    toolUi.query = getPendingToolCallQueryPreview(toolCall);
    toolUi.reason = cleanActiveToolCallReason(toolCall.reason || toolUi.reason || '');
    toolUi.raw = toolCall.raw || toolUi.raw || '';
    toolUi.status = 'receiving';
    message.skipReveal = true;
    return toolUi;
};

/**
 * @param {any} message
 * @param {any[]} toolCalls
 * @param {any} [options]
 * @returns {any[]}
 */
export const attachActiveToolCallsToAssistant = (message, toolCalls, options = {}) => {
    // `options` is passed along but never read: appendActiveToolCallsToAssistant
    // takes it for signature symmetry only (locked by the "accepts a third
    // argument" test). The directive expires if that ever changes.
    // @ts-expect-error third argument is accepted and ignored
    const toolUis = appendActiveToolCallsToAssistant(message, toolCalls, options);
    if (toolUis.length === 0) return [];
    stripActiveToolCallsFromAssistant(message, toolCalls);
    return toolUis;
};

// What a call carries after the user stopped the generation while it was still
// working. History and the pipeline only know done, error and the working
// states, so the call is filed as an error; isCancelledActiveToolCall lets the
// step list show it as cancelled instead of failed.
export const ACTIVE_TOOL_CANCELLED_ERROR = '生成已中止';

export const markActiveToolCallCancelled = (toolUi) => {
    toolUi.status = 'error';
    toolUi.error = ACTIVE_TOOL_CANCELLED_ERROR;
    toolUi.resultText = toolUi.resultText || toolUi.error;
};

export const isCancelledActiveToolCall = (toolUi) => !!toolUi && toolUi.status === 'error' && toolUi.error === ACTIVE_TOOL_CANCELLED_ERROR;
