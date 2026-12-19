// active-tools-ui — the UI model of a tool call (createActiveToolUi) and attaching or upserting calls on an assistant message. Moved verbatim out of app.mjs setup() (architecture slimming B1a); pure over the objects it is given (it mutates the message passed in, as before). The cancelled-call pair at the end was added on 2026-12-19. Sits above active-tools-format, which holds the UI group key. Locks: tests/active-tools-ui.test.mjs and tests/module-free-variables.test.mjs.

import { ACTIVE_TOOL_DEFAULT_RESULT_COUNT, ACTIVE_TOOL_MEMORY_TYPE } from './active-tools-definitions.mjs';
import { getPendingToolCallQueryPreview } from './active-tools-format.mjs';
import { cleanActiveToolCallReason, generateUUID, stripActiveToolCallsFromAssistant } from './utils.mjs';

/**
 * A tool call as it is shown on an assistant message (message.toolCalls). The
 * pipeline writes status, resultCount, resultText and error on it while the
 * call runs; everything else is filled in by createActiveToolUi.
 *
 * @typedef {Object} ActiveToolUi
 * @property {string} id Fresh UUID, or the id of the pending entry it replaced.
 * @property {string} toolId
 * @property {string} toolType
 * @property {number} toolResultCount
 * @property {string} name
 * @property {string} callName The add or cover tag name shown for the call.
 * @property {string} baseCallName
 * @property {string} mode
 * @property {string} query
 * @property {string} raw
 * @property {string} reason
 * @property {'queued'|'running'|'receiving'|'done'|'error'|'continuing'} status
 * @property {boolean} isOpen
 * @property {string} reasoning
 * @property {boolean} isReasoningOpen
 * @property {number} resultCount
 * @property {string} resultText
 * @property {string} error
 */

/**
 * An assistant message that carries tool calls. Only the members this module
 * reads or writes are listed.
 *
 * @typedef {Object} ActiveToolUiMessage
 * @property {ActiveToolUi[]} [toolCalls] Created when missing.
 * @property {string} [_activeToolPendingUiId] Set while a receiving call is on the message.
 * @property {boolean} [skipReveal]
 */

/**
 * @param {import('./active-tools-definitions.mjs').ActiveToolCallInput} toolCall
 * @param {ActiveToolUi['status']} [initialStatus]
 * @returns {ActiveToolUi}
 */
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
 * Appends one UI entry per parsed call to message.toolCalls (replacing the
 * receiving entry when the first call carries the pending id).
 *
 * @param {ActiveToolUiMessage} message
 * @param {import('./active-tools-definitions.mjs').ActiveToolCallInput[]} toolCalls
 * @returns {ActiveToolUi[]}
 */
export const appendActiveToolCallsToAssistant = (message, toolCalls) => {
    if (!message || !Array.isArray(toolCalls) || toolCalls.length === 0) return [];
    if (!Array.isArray(message.toolCalls)) message.toolCalls = [];

    /** @type {ActiveToolUi[]} */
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

/**
 * Keeps one receiving entry on the message while a call is still streaming in.
 *
 * @param {ActiveToolUiMessage} message
 * @param {import('./active-tools-definitions.mjs').ActiveToolCallInput} toolCall
 * @returns {ActiveToolUi | null}
 */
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
 * @param {ActiveToolUiMessage} message
 * @param {import('./active-tools-definitions.mjs').ActiveToolCallInput[]} toolCalls
 * @param {any} [options]
 * @returns {ActiveToolUi[]}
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

/**
 * @param {ActiveToolUi} toolUi
 * @returns {void}
 */
export const markActiveToolCallCancelled = (toolUi) => {
    toolUi.status = 'error';
    toolUi.error = ACTIVE_TOOL_CANCELLED_ERROR;
    toolUi.resultText = toolUi.resultText || toolUi.error;
};

/**
 * @param {?ActiveToolUi} [toolUi]
 * @returns {boolean}
 */
export const isCancelledActiveToolCall = (toolUi) => !!toolUi && toolUi.status === 'error' && toolUi.error === ACTIVE_TOOL_CANCELLED_ERROR;
