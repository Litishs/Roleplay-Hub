// assistant-stream-sink — send-pipeline stage: assistant message creation
// and streamed text accumulation.
//
// Owns the append machinery that turns stream deltas into chat history
// messages: batching (RPHRuntimePolicy.streamFlushMs), the continuation
// join semantics ('\n\n' separator when fresh content lands in an old
// bubble), the active-tool capture hook and draft-persistence kick-off.
//
// Extracted from useMessageSender.generateResponseCore (audit 2026-11-27
// #7) with the behavior locked by tests/send-pipeline-behavior.test.mjs.
// One instance per generation.

import { reactive } from 'vue';
import { generateUUID } from '../../modules/utils.mjs';
import { RPHRuntimePolicy } from '../../modules/runtime-policy.mjs';

export function createAssistantStreamSink({
    settings,
    isReceiving,
    chatHistory,
    currentCharacter,
    activeToolContinuationHasResponse,
    promoteActiveToolCallsFromAssistant,
    startDraftPersistence,
    continuingAssistantMessage,
    continuationToolCallId
}) {
    let current = null;
    let continuationContentStarted = false;
    let continuationReasoningStarted = false;

    let continuationToolCall = null;
    if (continuingAssistantMessage && continuationToolCallId && Array.isArray(continuingAssistantMessage.toolCalls)) {
        continuationToolCall = continuingAssistantMessage.toolCalls.find(call => call && call.id === continuationToolCallId) || null;
        if (continuationToolCall && typeof continuationToolCall.reasoning !== 'string') continuationToolCall.reasoning = '';
    }

    const prepareAssistantMessageForAppend = (message) => {
        if (!message) return null;
        if (!message.id) message.id = generateUUID();
        if (typeof message.content !== 'string') message.content = '';
        if (typeof message.reasoning !== 'string') message.reasoning = '';
        if (message.isCotOpen === undefined) message.isCotOpen = false;
        if (message.isReasoningOpen === undefined) message.isReasoningOpen = true;
        if (message.isReasoningUserToggled === undefined) message.isReasoningUserToggled = false;
        if (message.isReasoningAutoCollapsed === undefined) message.isReasoningAutoCollapsed = false;
        message.shouldAnimate = !continuingAssistantMessage;
        return message;
    };

    const pendingStreamAppends = new Map();
    let streamAppendTimer = null;

    const commitAssistantText = (message, field, text) => {
        if (!message || !text) return;
        const isContinuation = continuingAssistantMessage && message.id === continuingAssistantMessage.id;
        const startedKey = field === 'reasoning' ? 'continuationReasoningStarted' : 'continuationContentStarted';
        const hasStarted = field === 'reasoning' ? continuationReasoningStarted : continuationContentStarted;

        if (field === 'content' && message._activeToolCaptureActive) {
            message._activeToolPendingText = `${message._activeToolPendingText || ''}${text}`;
            promoteActiveToolCallsFromAssistant(message);
            if (isContinuation) {
                if (!hasStarted) continuationContentStarted = true;
                activeToolContinuationHasResponse.value = true;
            }
            return;
        }

        const existing = String(message[field] || '');

        if (isContinuation && !hasStarted && existing.trim()) {
            message[field] = existing.replace(/\s+$/, '') + '\n\n' + text;
        } else {
            message[field] = existing + text;
        }

        if (isContinuation && !hasStarted) {
            if (startedKey === 'continuationReasoningStarted') continuationReasoningStarted = true;
            else continuationContentStarted = true;
        }
        if (field === 'content') {
            promoteActiveToolCallsFromAssistant(message);
        }
        if (isContinuation) activeToolContinuationHasResponse.value = true;
    };

    const flushStreamAppends = () => {
        if (streamAppendTimer) clearTimeout(streamAppendTimer);
        streamAppendTimer = null;
        const pending = [...pendingStreamAppends.values()];
        pendingStreamAppends.clear();
        pending.forEach(({ message, field, text }) => commitAssistantText(message, field, text));
    };

    const appendAssistantText = (message, field, text) => {
        if (!message || !text) return;
        if (!settings.stream || !isReceiving.value) {
            commitAssistantText(message, field, text);
            return;
        }
        const key = `${message.id || 'pending'}:${field}`;
        const pending = pendingStreamAppends.get(key);
        if (pending) pending.text += text;
        else pendingStreamAppends.set(key, { message, field, text });
        if (!streamAppendTimer) streamAppendTimer = setTimeout(
            flushStreamAppends,
            RPHRuntimePolicy?.limits?.streamFlushMs || 50
        );
    };

    const appendAssistantReasoning = (message, text) => {
        if (!message || !text) return;
        if (continuationToolCall && continuingAssistantMessage && message.id === continuingAssistantMessage.id) {
            appendAssistantText(message, 'reasoning', text);
            return;
        }
        appendAssistantText(message, 'reasoning', text);
    };

    const createAssistantMessage = (content = '', reasoning = '') => reactive({
        role: 'assistant',
        name: currentCharacter.value.name,
        content: content || '',
        reasoning: reasoning || '',
        id: generateUUID(),
        shouldAnimate: true,
        isCotOpen: false,
        isReasoningOpen: true,
        isReasoningUserToggled: false,
        isReasoningAutoCollapsed: false,
        storageStatus: 'draft'
    });

    const ensureAssistantMessage = (content = '', reasoning = '') => {
        if (current) return current;
        if (continuingAssistantMessage) {
            current = prepareAssistantMessageForAppend(continuingAssistantMessage);
            current.storageStatus = 'draft';
            if (reasoning) appendAssistantReasoning(current, reasoning);
            if (content) appendAssistantText(current, 'content', content);
            isReceiving.value = true;
            startDraftPersistence(current);
            return current;
        }

        current = createAssistantMessage(content, reasoning);
        promoteActiveToolCallsFromAssistant(current);
        chatHistory.value.push(current);
        isReceiving.value = true;
        startDraftPersistence(current);
        return current;
    };

    return {
        // The message this sink created or continued (null until the first
        // append); the network loop mirrors it into its local variable.
        get current() { return current; },
        continuationToolCall: () => continuationToolCall,
        ensureAssistantMessage,
        appendAssistantText,
        appendAssistantReasoning,
        flushStreamAppends,
        finalizeContinuation: () => {
            if (continuationToolCall && continuationToolCall.status === 'continuing') {
                continuationToolCall.status = 'done';
            }
        }
    };
}
