// chat-response-reader — send-pipeline stage: consuming the chat HTTP
// response into the assistant stream sink.
//
// Owns the SSE chunk loop (per-line data: parsing, native-reasoning rAF
// batching, thinking flag toggles) and the non-streaming reader with its
// forced-SSE fallback (APIs that return stream text even with stream=false).
//
// Extracted verbatim from useMessageSender.generateResponseCore (audit
// 2026-11-27 #7). The retry loop, the empty-response classification and
// the usage accounting stay in the composable — only the reading is here.
//
// Console output in this file is metadata-only by contract
// (tests/send-pipeline-console-privacy-contract.test.mjs scans it).

import { nextTick } from 'vue';

export async function readChatResponse({
    response,
    contentType,
    settings,
    sink,
    continuingAssistantMessage,
    isThinking,
    collapseNativeReasoning,
    extractNativeReasoning,
    extractApiErrorMessage,
    formatApiErrorMessage,
    getApiUsagePayload,
    throwApiError,
    markMeaningfulChatActivity,
    abortForChatTimeout,
    raceWithTimeout,
    generationController,
    requestDiagnostic,
    chatGuard
}) {
    let responseUsage = null;
    let assistantMessage = sink.current;

    const isStream = settings.stream && contentType && contentType.includes('text/event-stream');

    if (isStream) {
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        let pendingNativeReasoning = '';
        let nativeReasoningFlushRaf = null;
        const applyPendingNativeReasoning = () => {
            if (!assistantMessage || !pendingNativeReasoning) return;
            sink.appendAssistantReasoning(assistantMessage, pendingNativeReasoning);
            pendingNativeReasoning = '';
        };
        const scheduleNativeReasoningFlush = () => {
            if (!assistantMessage || !pendingNativeReasoning || nativeReasoningFlushRaf) return;
            nativeReasoningFlushRaf = requestAnimationFrame(() => {
                nativeReasoningFlushRaf = null;
                applyPendingNativeReasoning();
            });
        };
        const flushNativeReasoning = () => {
            if (!assistantMessage || !pendingNativeReasoning) return;
            if (nativeReasoningFlushRaf) {
                cancelAnimationFrame(nativeReasoningFlushRaf);
                nativeReasoningFlushRaf = null;
            }
            applyPendingNativeReasoning();
        };

        while (true) {
            const { done, value } = await raceWithTimeout(
                reader.read(),
                chatGuard.getRemainingMs(),
                () => {
                    abortForChatTimeout(chatGuard.getTimeout(Date.now() + 5) || {
                        message: 'Generation stream timed out',
                        stage: chatGuard.hasMeaningful() ? 'timed_out_streaming' : 'timed_out_waiting_first_token'
                    });
                    reader.cancel?.().catch?.(() => { });
                },
                chatGuard.hasMeaningful()
                    ? 'Generation stream idle timed out'
                    : 'Generation first token timed out',
                generationController.signal
            );
            if (done) break;
            requestDiagnostic?.networkChunk(value?.byteLength || 0);

            buffer += decoder.decode(value, { stream: true });
            const lines = buffer.split('\n');
            buffer = lines.pop();

            let streamDone = false;
            for (const line of lines) {
                const trimmedLine = line.trim();
                if (!trimmedLine) continue;

                if (trimmedLine.startsWith('data:')) {
                    const dataStr = trimmedLine.slice(5).trimStart();
                    if (dataStr === '[DONE]') {
                        // Terminal marker: treat the stream as complete instead
                        // of waiting for connection close. Some OpenAI-compatible
                        // relays answer over a keep-alive connection without a
                        // length/chunked terminator, so the body never "ends" and
                        // reader.read() would hang after the content arrived
                        // (device 2026-11-29: tool-continuation hang with the
                        // fake API; normal relays that close or use chunked
                        // framing never hit this).
                        streamDone = true;
                        Promise.resolve(reader.cancel?.()).catch(() => { });
                        break;
                    }

                    try {
                        const data = JSON.parse(dataStr);
                        const apiError = extractApiErrorMessage(data, response.status);
                        if (apiError) throwApiError(apiError);
                        responseUsage = getApiUsagePayload(data) || responseUsage;

                        const choice = data.choices?.[0];
                        if (!choice) continue;

                        const delta = choice.delta || choice.message || {};
                        const rawContent = delta.content || '';
                        const content = (!assistantMessage && !String(rawContent).trim()) ? '' : rawContent;
                        const reasoning = extractNativeReasoning(delta) || extractNativeReasoning(choice);
                        markMeaningfulChatActivity(rawContent, reasoning);
                        requestDiagnostic?.reasoning(reasoning);
                        requestDiagnostic?.content(rawContent);

                        if (content || reasoning) {
                            let seededContent = false;
                            let seededReasoning = false;
                            if (!assistantMessage) {
                                if (reasoning) {
                                    isThinking.value = true;
                                }
                                assistantMessage = sink.ensureAssistantMessage(content, reasoning);
                                seededContent = !!content;
                                seededReasoning = !!reasoning;
                                if (seededContent && !reasoning) {
                                    isThinking.value = false;
                                    collapseNativeReasoning(assistantMessage);
                                }
                                await nextTick();
                            }

                            if (reasoning && !seededReasoning) {
                                pendingNativeReasoning += reasoning;
                                isThinking.value = true;
                                scheduleNativeReasoningFlush();
                            }

                            if (content && !seededContent) {
                                flushNativeReasoning();
                                sink.appendAssistantText(assistantMessage, 'content', content);
                                isThinking.value = false;
                                collapseNativeReasoning(assistantMessage);
                            }

                        }
                    } catch (e) {
                        if (e.isApiError) throw e;
                        if (/error/i.test(dataStr)) throw new Error(formatApiErrorMessage(response.status, dataStr));
                        console.warn('Error parsing stream chunk:', e);
                    }
                }
            }
            if (streamDone) break;
        }
        flushNativeReasoning();
    } else {
        // Non-streaming response handling
        // Compatibility Fix: Some APIs force return SSE format even if stream=false
        // We read as text first to handle both valid JSON and "forced stream" text
        const rawText = await raceWithTimeout(
            response.text(),
            chatGuard.getRemainingMs(),
            () => abortForChatTimeout(chatGuard.getTimeout(Date.now() + 5) || {
                message: 'Generation first token timed out',
                stage: 'timed_out_waiting_first_token'
            }),
            'Generation first token timed out',
            generationController.signal
        );
        requestDiagnostic?.networkChunk(new TextEncoder().encode(rawText).byteLength);
        let content = '';

        try {
            // 1. Try parsing as standard JSON
            const data = JSON.parse(rawText);
            const apiError = extractApiErrorMessage(data, response.status);
            if (apiError) throwApiError(apiError);
            responseUsage = getApiUsagePayload(data) || responseUsage;

            const msg = data.choices?.[0]?.message || {};
            content = msg.content || '';
            const reasoning = extractNativeReasoning(msg) || extractNativeReasoning(data.choices?.[0]);
            markMeaningfulChatActivity(content, reasoning);
            requestDiagnostic?.reasoning(reasoning);
            requestDiagnostic?.content(content);

            if (reasoning && !content) {
                isThinking.value = true;
            } else {
                isThinking.value = false;
            }

            if (content || reasoning) {
                assistantMessage = sink.ensureAssistantMessage(content, reasoning);
                if (!continuingAssistantMessage) {
                    assistantMessage.isReasoningOpen = !(reasoning && content);
                    assistantMessage.isReasoningAutoCollapsed = !!(reasoning && content);
                } else if (reasoning && content) {
                    collapseNativeReasoning(assistantMessage);
                }
            }
        } catch (e) {
            if (e.isApiError) throw e;
            // 2. If JSON fails, try parsing as SSE text (data: {...})
            // This handles cases where API returns stream format even if stream=false
            console.log('Non-standard JSON response detected, attempting manual SSE parsing...');
            const lines = rawText.split('\n');
            let finalReasoning = '';
            for (const line of lines) {
                const trimmedLine = line.trim();
                if (trimmedLine.startsWith('data:')) {
                    const dataStr = trimmedLine.replace(/^data:\s*/, '');
                    if (dataStr === '[DONE]') continue;
                    try {
                        const chunk = JSON.parse(dataStr);
                        const apiError = extractApiErrorMessage(chunk, response.status);
                        if (apiError) throwApiError(apiError);
                        responseUsage = getApiUsagePayload(chunk) || responseUsage;

                        const choice = chunk.choices?.[0];
                        if (!choice) continue;

                        const delta = choice.delta || choice.message || {};
                        const chunkContent = delta.content || '';
                        const chunkReasoning = extractNativeReasoning(delta) || extractNativeReasoning(choice);
                        markMeaningfulChatActivity(chunkContent, chunkReasoning);

                        if (chunkContent) {
                            content += chunkContent;
                        }
                        if (chunkReasoning) {
                            finalReasoning += chunkReasoning;
                        }
                        requestDiagnostic?.reasoning(chunkReasoning);
                        requestDiagnostic?.content(chunkContent);
                    } catch (err) {
                        if (err.isApiError) throw err;
                        if (/error/i.test(dataStr)) throw new Error(formatApiErrorMessage(response.status, dataStr));
                        // Ignore invalid chunks
                    }
                }
            }

            if (content || finalReasoning) {
                assistantMessage = sink.ensureAssistantMessage(content, finalReasoning);
                if (!continuingAssistantMessage) {
                    assistantMessage.isReasoningOpen = !(finalReasoning && content);
                    assistantMessage.isReasoningAutoCollapsed = !!(finalReasoning && content);
                } else if (finalReasoning && content) {
                    collapseNativeReasoning(assistantMessage);
                }

            }
        }
    }

    return { isStream, responseUsage };
}
