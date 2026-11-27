// useMessageSender — chat message generation pipeline (Phase 2, roadmap 2.2)
//
// Owns the send-path business logic previously inlined in app.mjs setup():
// the chat request resilience policy (timeouts / retry backoff / friendly
// error classification), the generateResponseCore context-assembly and
// streaming pipeline, and the generateResponse top-level error recovery
// wrapper. Also owns the waitTimer interval handle — every read and write
// of it lives inside this pipeline, so it is private to the composable.
//
// Pattern contract (locked by tests/composables-contract.test.mjs):
// - The composable is a logic factory: it receives its collaborators from
//   app.mjs as a flat deps object (chat/memory/worldinfo/settings state
//   refs, API helpers, tool and UI-template pipeline functions) and
//   returns { generateResponse }. All other call sites (sendMessage,
//   regenerateMessage, tool continuation, triggered sends) stay in
//   app.mjs and call the returned function.
// - app.mjs calls this composable exactly once per setup(), after the last
//   dep (handleActiveToolCallFromAssistant) is defined; generateResponse is
//   only ever invoked at runtime, so the late binding is safe.
// - The moved code is byte-identical to the app.mjs original except for
//   the deps destructuring at the top.

import { nextTick, reactive } from 'vue';
import { RPHRequestDiagnostics } from '../modules/request-diagnostics.mjs';
import { RPHRuntimePolicy, resolveRequestTimeouts } from '../modules/runtime-policy.mjs';
import { create as createChatRequestGuard } from '../modules/chat-request-guard.mjs';
import { generateUUID, yieldToUi } from '../modules/utils.mjs';
import { filterBlockedStyleText } from '../modules/style-filter.mjs';
import { stripMemoryCitations } from '../modules/memory-citation.mjs';
import { buildWorldInfoScan } from './send-pipeline/world-info-scan.mjs';
import { buildBaseMessages, applyMessageInjections, buildApiMessages } from './send-pipeline/message-assembly.mjs';

export function useMessageSender(deps) {
    const {
        // chat state / generation flags
        abortController,
        chatHistory,
        appendMessageImageDescriptions,
        isGenerating,
        isReceiving,
        isRemoteGenerating,
        isThinking,
        pendingActiveToolContext,
        activeToolContinuationMessageId,
        activeToolContinuationToolCallId,
        activeToolContinuationHasResponse,
        lastContextMessages,
        lastTriggeredWorldInfos,
        recentGenerationTimes,
        currentWaitTime,
        waitHint,
        // persona / character / settings / presets
        user,
        settings,
        currentCharacter,
        buildUserInfoPrompt,
        getCurrentCharacterPrompt,
        syncChatModelFromPresets,
        presets,
        presetGroups,
        normalizePreset,
        estimateTokens,
        estimateMessagesTokens,
        getMaxOutputTokens,
        // world info / context assembly
        worldInfo,
        worldInfoSettings,
        getWorldInfoTokenBudget,
        getContextTokenBudget,
        MIN_CONTEXT_FLOORS,
        buildConversationTurnSnapshot,
        postprocessContextMessages,
        getPostprocessedChatMessages,
        processRegex,
        stripDisabledImageGenContext,
        // memory
        memorySummaries,
        memorySettings,
        isVectorMemoryRecallContent,
        isRoleMemoryContextContent,
        extractMemoryFromChat,
        buildMemoryContextForPrompt,
        getLastMemoryRecallStats,
        // UI template pipeline
        updateUiTemplatesFromChat,
        stripUiTemplateContextInjection,
        stripUiTemplateUpdateBlock,
        buildUiTemplateContextSystemPrompt,
        buildMainModelUiTemplateUpdatePrompt,
        applyMainModelUiTemplateUpdates,
        // active tools
        appendActiveToolReminderToLatestUserMessage,
        buildActiveToolSystemPrompt,
        buildActiveToolResultPayload,
        resetActiveToolResultContext,
        promoteActiveToolCallsFromAssistant,
        handleActiveToolCallFromAssistant,
        // rendering / message formatting helpers
        extractNativeReasoning,
        collapseNativeReasoning,
        collapseActiveNativeReasoning,
        createCharacterErrorReply,
        appendAssistantResponseError,
        toggleSpeakMessage,
        // API request helpers
        getChatProvider,
        getChatProviderEndpoint,
        getProviderDisplayName,
        extractApiErrorMessage,
        formatApiErrorMessage,
        throwApiError,
        friendlyNetworkErrorMessage,
        normalizeApiUsage,
        getApiUsagePayload,
        recordApiUsage,
        abortSafely,
        raceWithTimeout,
        // account balance guard (cache-only threshold check before sending)
        confirmBalanceAllowsRequest,
        // app.mjs orchestration (persistence / stats / toast / diagnostics scope)
        saveChatHistoryNow,
        startDraftPersistence,
        stopDraftPersistence,
        scheduleChatStatsRecompute,
        showToast,
        getCurrentChatStorageScopeId,
        buildDiagnosticsToastAction,
    } = deps;

    // Generation wait-timer handle (private: all uses are in this pipeline)
    let waitTimer = null;

        // --- Chat request resilience (timeout / retry / friendly errors) ---
        // 超时阈值可在 设置 → API 连接与服务 → 聊天参数 中调整（秒），实际值经
        // resolveRequestTimeouts 从 settings 解析并封顶；这里的默认值仅用于
        // 兜底文档化（settings 字段缺失/非法时由 resolve 回退到同一默认）。
        const CHAT_MAX_ATTEMPTS = 3;
        const CHAT_RETRY_BASE_DELAY_MS = 800;
        const sleepChatRetry = (attempt) => new Promise(resolve => setTimeout(resolve, CHAT_RETRY_BASE_DELAY_MS * attempt));
        // 2026-09-04 bug2 (reasoning without content): a reasoning-heavy model like
        // deepseek-v4-flash sometimes spends its entire output budget on chain-of-
        // thought tokens and returns zero content.  The existing postprocess path
        // catches this and shows a human-friendly error, but requires the user to
        // manually tap retry.  We now classify this as a *retryable* semantic
        // failure and consume one of CHAT_MAX_ATTEMPTS retries automatically.
        // Rules:
        //   - only when there are no pending tool calls (tool-call replies
        //     legitimately have empty content followed by tool results);
        //   - both postprocess and pre-attempt-complete checkpoints share the
        //     same predicate so we retry early *and* still surface the final
        //     friendly error if all retries fail.
        const isDegenerateReasoningOnlyReply = ({ content = '', reasoning = '', hasPendingToolCalls = false }) => {
            if (hasPendingToolCalls) return false;
            const hasReasoning = !!String(reasoning || '').trim();
            const hasContent = !!String(content || '').trim();
            return hasReasoning && !hasContent;
        };

        const buildPayloadForAttempt = ({ settings, requestModel, apiMessages, getMaxOutputTokens }) => {
            const baseTemp = Number.isFinite(Number(settings.temperature)) ? Number(settings.temperature) : 1.0;
            const temperature = Math.min(2.0, Math.max(0.0, baseTemp));
            const baseMax = Math.max(64, Number.isFinite(Number(getMaxOutputTokens())) ? Number(getMaxOutputTokens()) : 1024);
            const payload = {
                model: requestModel,
                messages: apiMessages,
                temperature,
                max_tokens: baseMax,
                stream: settings.stream,
                ...(settings.stream ? { stream_options: { include_usage: true } } : {}),
                // Inline panel reasoning strength; providers that don't support the
                // parameter ignore it server-side, so we only add it when set.
                ...(settings.reasoningEffort ? { reasoning_effort: settings.reasoningEffort } : {})
            };
            return { payload };
        };

        const truncateErrorMessage = (message, maxLength = 600) => {
            const text = String(message || '');
            return text.length > maxLength ? text.slice(0, maxLength) + '…' : text;
        };

        const isRetryableChatHttpStatus = (status) => status === 429 || (status >= 500 && status <= 599);
        const isRetryableChatNetworkError = (error) => {
            if (!error) return false;
            if (error?.name === 'AbortError') return /timed out/i.test(String(error?.message || ''));
            // 2026-08-28: classify by message, not by error name. Chrome/Safari/Firefox
            // all report real fetch failures as TypeError, but so do programming errors
            // ("x is not a function"); only network-shaped messages deserve retries.
            return /failed to fetch|network error|networkerror|networkrequestfailed|load failed/i.test(String(error?.message || ''));
        };
        const isUserAbortError = (error) => error?.name === 'AbortError' && !/timed out/i.test(String(error?.message || ''));

        // Refactored generation logic
        const generateResponseCore = async (startTime = null, options = {}) => {
            const reuseGeneratingState = options.reuseGeneratingState === true;
            if (isGenerating.value && !reuseGeneratingState) return;
            const activeToolDepth = Number(options.activeToolDepth) || 0;
            const continueAssistantMessageId = options.continueAssistantMessageId || null;
            const continuationToolCallId = options.continuationToolCallId || null;
            const requestModel = syncChatModelFromPresets();

            if (!requestModel) {
                showToast('请先在设置中选择聊天模型', 'error');
                return;
            }

            if (!currentCharacter.value) {
                showToast('请先选择一个角色', 'error');
                return;
            }

            const continuationTargetMessage = continueAssistantMessageId
                ? chatHistory.value.find(msg => msg && msg.role === 'assistant' && msg.id === continueAssistantMessageId) || null
                : null;
            if (!continuationTargetMessage && activeToolDepth === 0) {
                resetActiveToolResultContext();
            }

            // Account-balance guard (2026-11-25): reads the cached balance only —
            // never awaits the network here, so an offline device cannot stall a
            // send. Modes are off/warn/block (settings.balanceGuardMode); a block
            // still asks once instead of refusing outright, because a stale
            // reading must not strand the user. Tool continuations skip the
            // check: the user already paid for the turn in flight.
            if (activeToolDepth === 0 && typeof confirmBalanceAllowsRequest === 'function') {
                const allowed = await confirmBalanceAllowsRequest(getChatProvider().providerId, '聊天供应商');
                if (!allowed) return;
            }

            isGenerating.value = true;
            // 工具续写时内容会回填到旧气泡里，这里先占住“已在接收”的状态，
            // 避免底部全局 typing 占位气泡冒出来。
            isReceiving.value = !!continuationTargetMessage;
            isThinking.value = false;
            activeToolContinuationMessageId.value = continuationTargetMessage?.id || null;
            activeToolContinuationToolCallId.value = continuationTargetMessage ? continuationToolCallId : null;
            activeToolContinuationHasResponse.value = false;
            const generationController = new AbortController();
            abortController.value = generationController;
            let generationStartTime = startTime || Date.now();
            let wasCancelled = false;
            // 修复 2026-08-05 真机回归: watchdog 曾以 const 声明在 try 块内,
            // finally 块引用时抛 ReferenceError; 提升到函数作用域并统一清理。
            let chatWatchdog = null;
            // 2026-08-28: pin the chat provider once per generation so the URL,
            // Authorization header and diagnostics all read the same provider.
            // Prevents mid-retry drift and surfaces misconfigured chat providers
            // (empty API key / wrong URL) instead of misleading "network failed".
            const chatProviderForRequest = getChatProvider();
            const chatUrl = getChatProviderEndpoint('chat/completions');
            // Scope passes ids only — the journal whitelist (request-diagnostics
            // sanitizeScope) drops free-text fields like character names by
            // design; do not add them back.
            const diagnosticScope = {
                characterId: currentCharacter.value?.id || '',
                chatScopeId: getCurrentChatStorageScopeId?.() || ''
            };
            let requestDiagnostic = RPHRequestDiagnostics?.start({
                url: chatUrl,
                scope: diagnosticScope,
                payload: {
                    model: requestModel,
                    messages: [],
                    temperature: settings.temperature,
                    reasoning_effort: settings.reasoningEffort || undefined,
                    stream: settings.stream,
                    providerId: chatProviderForRequest.providerId,
                    providerApiUrl: chatProviderForRequest.apiUrl,
                    hasApiKey: !!chatProviderForRequest.apiKey
                },
                requestType: activeToolDepth > 0 ? 'tool_continuation' : 'chat'
            }) || null;
            // Journal breadcrumb: runtime error records carry this trail so an
            // export shows what was in flight when something blew up.
            RPHRequestDiagnostics?.breadcrumb?.('generation_start', { toolDepth: String(activeToolDepth || 0) });

            // Start Timer
            const startTimer = () => {
                if (waitTimer) clearInterval(waitTimer);
                currentWaitTime.value = '0.0';
                waitTimer = setInterval(() => {
                    const now = Date.now();
                    currentWaitTime.value = ((now - generationStartTime) / 1000).toFixed(1);
                }, 100);
            };
            startTimer(); // Start timer immediately upon request initiation

            // --- Advanced World Info Processing ---

            // Let the user bubble paint before the synchronous context assembly
            // (world-info scan, regex pass, memory/tool injection) blocks the
            // main thread.
            await yieldToUi();

            const postprocessedChatHistory = getPostprocessedChatMessages(chatHistory.value, { includeSystem: false });
            // Contents are immutable for this generation, so the per-depth join
            // can be shared by every entry that uses the same scan depth.
            const postprocessedChatContents = postprocessedChatHistory.map(m => m.content);

            // World info scan stage: trigger matching, probability rolls, budget
            // selection, position grouping and the metadata-only trigger log.
            const worldInfoStage = buildWorldInfoScan({
                entries: worldInfo.value.filter(e => e.enabled !== false),
                worldInfoSettings,
                postprocessedChatContents,
                getWorldInfoTokenBudget,
                estimateTokens
            });
            const { budgetedEntries, wiGroups } = worldInfoStage;

            // Construct Prompt Parts
            // Message assembly stage: prompt parts + base message list.
            const { messages: baseMessages, safeTargetLimit } = buildBaseMessages({
                wiGroups,
                presets,
                presetGroups,
                normalizePreset,
                currentCharacter,
                chatHistory,
                user,
                buildUserInfoPrompt,
                getCurrentCharacterPrompt,
                buildActiveToolSystemPrompt,
                buildUiTemplateContextSystemPrompt,
                memorySettings,
                memorySummaries,
                buildMemoryContextForPrompt,
                buildConversationTurnSnapshot,
                getContextTokenBudget,
                estimateMessagesTokens,
                estimateTokens,
                MIN_CONTEXT_FLOORS,
                postprocessedChatHistory,
                stripUiTemplateContextInjection,
                stripUiTemplateUpdateBlock,
                stripDisabledImageGenContext,
                stripMemoryCitations
            });
            let messages = baseMessages;
            const getWorldInfoDisplayName = (entry) => entry.comment || entry.name || '未命名条目';

            // v6 L3: lexical auto-recall happens inside
            // buildMemoryContextForPrompt (memory-view.buildMemoryRecall);
            // the send path no longer calls an embedding endpoint.
            // Activity Journal: lexical ledger recall summary.
            if (memorySettings.enabled) {
                const recallStats = getLastMemoryRecallStats();
                if (recallStats.count > 0) {
                    requestDiagnostic?.behavior?.({
                        name: 'memory_recall',
                        result: 'ok',
                        chars: recallStats.chars,
                        meta: { recalled: recallStats.count, mode: 'lexical' }
                    });
                }
            }

            // Message injection stage: @D / user_top / assistant_top /
            // UI-template instruction / active-tool payload, then regex pass.
            messages = applyMessageInjections({
                messages,
                wiGroups,
                safeTargetLimit,
                buildMainModelUiTemplateUpdatePrompt,
                appendActiveToolReminderToLatestUserMessage,
                pendingActiveToolContext,
                activeToolDepth,
                buildActiveToolResultPayload,
                postprocessContextMessages,
                processRegex
            });

            // Escape HTML helper
            const escapeHtml = (unsafe) => {
                if (!unsafe) return '';
                return unsafe
                    .replace(/&/g, "&amp;")
                    .replace(/</g, "&lt;")
                    .replace(/>/g, "&gt;")
                    .replace(/"/g, "&quot;")
                    .replace(/'/g, "&#039;");
            };

            // Pre-calculate trigger keyword floors via the scan stage
            const floorInfo = worldInfoStage.buildFloorInfo({ postprocessedChatHistory });
            const getWorldInfoTriggerText = (entry) => worldInfoStage.getWorldInfoTriggerText(entry, floorInfo);

            // Compute message-level World Info injections for Context Viewer.
            // Deferred one tick: it walks every message and runs highlight
            // regexes, which must not delay the request the user is waiting on.
            const buildContextViewerSnapshot = () => {
                let globalInjectedWIs = budgetedEntries.map(entry => ({
                    name: getWorldInfoDisplayName(entry),
                    triggers: getWorldInfoTriggerText(entry)
                }));
                lastContextMessages.value = messages.map(m => {
                    let injectedWIsMap = new Map();

                    (Array.isArray(m._worldInfoEntries) ? m._worldInfoEntries : []).forEach(entry => {
                        if (!entry) return;
                        injectedWIsMap.set(getWorldInfoDisplayName(entry), getWorldInfoTriggerText(entry));
                    });

                    const isMemoryMessage = m.role !== 'system' && isRoleMemoryContextContent(m.content);

                    // Detect Memory injections in this message
                    if (isMemoryMessage) {
                        const memoryContent = String(m.content || '');
                        const memoryFragmentTagCount = (memoryContent.match(/<memory_fragment\b/gi) || []).length;
                        const standardMemoryFragmentCloseCount = (memoryContent.match(/<\/memory_fragment>/gi) || []).length;
                        const legacyVectorMemoryTags = memoryContent
                            .split('\n')
                            .filter(l => /^<第\s*.+?次对话_相似度\s+.+>$/.test(l.trim()));
                        const vectorMemoryFragmentCount = memoryFragmentTagCount > 0
                            ? Math.max(1, standardMemoryFragmentCloseCount > 0 ? memoryFragmentTagCount : Math.ceil(memoryFragmentTagCount / 2))
                            : legacyVectorMemoryTags.length;
                        const isVectorMemoryMessage = isVectorMemoryRecallContent(memoryContent);
                        const memoryDisplayName = isVectorMemoryMessage ? '角色记忆（向量召回）' : '角色记忆';
                        const memoryTriggerText = isVectorMemoryMessage
                            ? `已注入 ${vectorMemoryFragmentCount} 个向量分片`
                            : '已注入';
                        injectedWIsMap.set(memoryDisplayName, memoryTriggerText);
                        if (!globalInjectedWIs.some(i => i.name === memoryDisplayName)) {
                            globalInjectedWIs.push({ name: memoryDisplayName, triggers: memoryTriggerText });
                        }
                    }

                    let renderedContent = escapeHtml(m.content);
                    // M2: memory citation handles ([M12], possibly chained) show
                    // highlighted in the context viewer wherever they appear.
                    renderedContent = renderedContent.replace(
                        /\[M\d{1,6}\]/g,
                        '<mark class="bg-purple-200/80 text-purple-900 border-b border-purple-400 font-bold font-mono px-0.5 rounded shadow-sm">$&</mark>'
                    );
                    // Sort keys by length descending to match longer phrases first
                    const sortedKeys = Array.from(floorInfo.keys()).sort((a, b) => b.length - a.length);
                    sortedKeys.forEach(k => {
                        if (k.length < 1) return;
                        const escapedK = k.replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&');
                        // Avoid replacing inside html tags like <mark class="...">
                        const safeRegex = new RegExp(`(${escapedK})(?![^<]*>)`, 'gi');
                        renderedContent = renderedContent.replace(safeRegex, '<mark class="bg-yellow-200/80 text-yellow-900 border-b border-yellow-400 font-bold px-0.5 mx-px rounded shadow-sm">$1</mark>');
                    });

                    // Highlight memory content with purple
                    if (isMemoryMessage) {
                        renderedContent = renderedContent.replace(
                            /&lt;\/?(?:role_memory_vector_recall|memory_fragment)\b[\s\S]*?&gt;/g,
                            '<mark class="bg-purple-200/80 text-purple-900 border-b border-purple-400 font-bold px-1 rounded shadow-sm">$&</mark>'
                        );
                        renderedContent = renderedContent.replace(
                            /\[角色记忆[^\]]*\]/g,
                            '<mark class="bg-purple-200/80 text-purple-900 border-b border-purple-400 font-bold px-1 rounded shadow-sm">$&</mark>'
                        );
                        renderedContent = renderedContent.replace(
                            /\[——[^—]*——\]/g,
                            '<mark class="bg-purple-100/80 text-purple-700 font-semibold px-0.5 rounded">$&</mark>'
                        );
                        renderedContent = renderedContent.replace(
                            /\[向量召回[^\]]*\]/g,
                            '<mark class="bg-teal-100/90 text-teal-800 border-b border-teal-300 font-semibold px-0.5 rounded">$&</mark>'
                        );
                    }

                    return {
                        role: m.role,
                        name: m.name,
                        content: m.content,
                        renderedContent: renderedContent,
                        floor: Number.isFinite(m._contextFloor) ? m._contextFloor : null,
                        isMemory: isMemoryMessage,
                        wiTriggers: Array.from(injectedWIsMap.entries()).map(([name, triggers]) => ({
                            name,
                            triggers
                        }))
                    };
                });
                // Store overall triggered entries based on actual injection order in the prompt
                lastTriggeredWorldInfos.value = globalInjectedWIs;
            };
            setTimeout(buildContextViewerSnapshot, 0);

            // Request copy: image descriptions join here only, then the
            // scheme-2 anti-degenerate reminder rides on the last user message.
            const apiMessages = buildApiMessages({ messages, appendMessageImageDescriptions });

            let generatedAssistantMessageId = null;
            let assistantMessage = null;
            let continuingAssistantMessage = continuationTargetMessage;
            let continuationToolCall = null;
            let continuationContentStarted = false;
            let continuationReasoningStarted = false;
            let responseUsage = null;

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
                if (assistantMessage) return assistantMessage;
                if (continuingAssistantMessage) {
                    assistantMessage = prepareAssistantMessageForAppend(continuingAssistantMessage);
                    assistantMessage.storageStatus = 'draft';
                    if (reasoning) appendAssistantReasoning(assistantMessage, reasoning);
                    if (content) appendAssistantText(assistantMessage, 'content', content);
                    isReceiving.value = true;
                    startDraftPersistence(assistantMessage);
                    return assistantMessage;
                }

                assistantMessage = createAssistantMessage(content, reasoning);
                promoteActiveToolCallsFromAssistant(assistantMessage);
                chatHistory.value.push(assistantMessage);
                isReceiving.value = true;
                startDraftPersistence(assistantMessage);
                return assistantMessage;
            };

            try {
                        // 2026-08-28: guard against an empty chat-provider key. Servers
                        // and gateways often drop the connection on an empty Authorization
                        // header, which surfaces later as a misleading TypeError
                        // ("failed to fetch") only after CHAT_MAX_ATTEMPTS retries.
                        // This message does not match friendlyNetworkErrorMessage's
                        // network patterns, so it passes through verbatim.
                        if (!chatProviderForRequest.apiKey) {
                            throw new Error(`聊天供应商「${getProviderDisplayName(chatProviderForRequest.providerId)}」未配置 API Key，请在设置中检查`);
                        }
                        const { payload: requestPayload } = buildPayloadForAttempt({
                            settings,
                            requestModel,
                            apiMessages,
                            getMaxOutputTokens
                        });
                        // Unified activity journal input: real payload size +
                        // reasoning-effort tag (chars only, never plaintext).
                        // Recorded here where the final payload exists so chars
                        // is a real number; the request fingerprint itself is
                        // still computed by the legacy start() compat layer.
                        const requestMessages = Array.isArray(requestPayload?.messages) ? requestPayload.messages : [];
                        requestDiagnostic?.input?.({
                            kind: 'chat_request',
                            chars: requestMessages.reduce((total, message) => total + String(message?.content || '').length, 0),
                            summary: (activeToolDepth > 0
                                ? `tool-continuation depth=${activeToolDepth}`
                                : 'chat generate')
                                + (settings.reasoningEffort ? ` · effort=${settings.reasoningEffort}` : '')
                        });
                        requestDiagnostic?.request(requestPayload, Date.now() - generationStartTime);
                        requestDiagnostic?.stage('waiting_headers');
                        let response = null;
                        // 2026-08-28: call the imported create() directly. The previous
                        // alias (`const chatRequestGuard = createChatRequestGuard`) turned
                        // every send into "chatRequestGuard.create is not a function",
                        // which friendlyNetworkErrorMessage misreported as a CORS error.
                        // 超时阈值从设置读取（秒→毫秒，clamp [10,1800]），每次发送时解析，
                        // 改设置无需重启即对下一次请求生效。
                        const chatTimeouts = resolveRequestTimeouts(settings);
                        const chatGuard = createChatRequestGuard({
                            firstByteMs: chatTimeouts.firstByteMs,
                            firstTokenMs: chatTimeouts.firstTokenMs,
                            streamIdleMs: chatTimeouts.streamIdleMs,
                            totalMs: chatTimeouts.totalMs
                        });
                        const abortForChatTimeout = (timeout) => {
                            if (!timeout) return;
                            requestDiagnostic?.stage(timeout.stage);
                            abortSafely(generationController, timeout.message);
                        };
                        const markMeaningfulChatActivity = (content, reasoning) => {
                            const wasMeaningful = chatGuard.hasMeaningful();
                            const marked = chatGuard.markMeaningful(content, reasoning);
                            if (marked && !wasMeaningful) {
                                requestDiagnostic?.stage('streaming');
                                if (waitHint) waitHint.value = ''; // 收到输出，过半预警完成使命
                            }
                            return marked;
                        };
                        chatWatchdog = setInterval(() => {
                            if (generationController.signal.aborted) return;
                            // 等待过半预警：还没收到任何有效输出且已过首字节阈值一半时，
                            // 在等待徽章旁提示用户“没卡死 + 可调超时”，避免干等。
                            if (waitHint && !chatGuard.hasMeaningful()) {
                                const elapsedMs = Date.now() - generationStartTime;
                                if (elapsedMs >= chatTimeouts.firstByteMs / 2) {
                                    waitHint.value = `已等待 ${Math.round(elapsedMs / 1000)}s，可在设置→API连接与服务→聊天参数中调整`;
                                }
                            }
                            abortForChatTimeout(chatGuard.getTimeout());
                        }, 1000);

                        for (let chatAttempt = 1; chatAttempt <= CHAT_MAX_ATTEMPTS; chatAttempt++) {
                            chatGuard.resetHeaders();
                            requestDiagnostic?.stage('waiting_headers');
                            requestDiagnostic?.behavior?.({
                                name: 'prepare_chat_attempt',
                                result: 'ok',
                                meta: {
                                    attempt: chatAttempt,
                                    maxAttempts: CHAT_MAX_ATTEMPTS,
                                    temperature: requestPayload.temperature,
                                    maxTokens: requestPayload.max_tokens
                                }
                            });
                            try {
                                response = await raceWithTimeout(
                                    fetch(chatUrl, {
                                        method: 'POST',
                                        headers: {
                                            'Content-Type': 'application/json',
                                            'Authorization': `Bearer ${chatProviderForRequest.apiKey}`
                                        },
                                        body: JSON.stringify(requestPayload),
                                        signal: generationController.signal
                                    }),
                                    chatGuard.getRemainingMs(),
                                    () => abortForChatTimeout({
                                        message: 'Generation first byte timed out',
                                        stage: 'timed_out_waiting_headers'
                                    }),
                                    'Generation first byte timed out',
                                    generationController.signal
                                );
                                chatGuard.markHeaders();
                                requestDiagnostic?.responseHeaders(response.status, response.headers.get('content-type') || '');
                                requestDiagnostic?.stage(response.ok ? 'waiting_first_token' : 'reading_error_response');

                                if (response.ok) break;

                                let errorDetail = '';
                                try {
                                    const errorText = await raceWithTimeout(
                                        response.text(),
                                        Math.min(30000, chatGuard.getRemainingMs()),
                                        () => abortForChatTimeout({
                                            message: 'Generation error response timed out',
                                            stage: 'timed_out_error_response'
                                        }),
                                        'Generation error response timed out',
                                        generationController.signal
                                    );
                                    try {
                                        const errorJson = JSON.parse(errorText);
                                        const apiError = extractApiErrorMessage(errorJson, response.status);
                                        if (apiError) throwApiError(apiError);
                                        errorDetail = errorJson;
                                    } catch (e) {
                                        if (e.isApiError) throw e;
                                        if (errorText) errorDetail = errorText;
                                    }
                                } catch (e) {
                                    if (e.isApiError) throw e;
                                }

                                const status = response.status;
                                if (isRetryableChatHttpStatus(status) && chatAttempt < CHAT_MAX_ATTEMPTS) {
                                    await sleepChatRetry(chatAttempt);
                                    continue;
                                }
                                const detailText = formatApiErrorMessage(status, errorDetail);
                                if (status === 429) {
                                    throw new Error('请求过于频繁（429），请稍后重试' + (detailText ? ': ' + detailText : ''));
                                }
                                // Insufficient balance (402, or a 4xx whose body says
                                // so) is a terminal, self-explanatory condition: retrying
                                // or showing the raw English provider error helps nobody.
                                if (status === 402 || /insufficient|余额不足|quota exceeded|credit/i.test(String(detailText || ''))) {
                                    throw new Error('当前供应商余额不足，请充值后重试' + (detailText ? `（${detailText}）` : ''));
                                }
                                throw new Error(detailText);
                            } catch (error) {
                                if (error?.isApiError) throw error;
                                if (generationController.signal.aborted) {
                                    throw generationController.signal.reason || error;
                                }
                                if (isUserAbortError(error)) throw error;
                                if (isRetryableChatNetworkError(error) && chatAttempt < CHAT_MAX_ATTEMPTS) {
                                    await sleepChatRetry(chatAttempt);
                                    continue;
                                }
                                if (isRetryableChatNetworkError(error)) {
                                    throw new Error(friendlyNetworkErrorMessage(error, chatUrl));
                                }
                                throw error;
                            }
                        }

                        // Check Content-Type to determine if we should stream
                        const contentType = response.headers.get('content-type');
                        const isStream = settings.stream && contentType && contentType.includes('text/event-stream');

                        if (isStream) {
                            const reader = response.body.getReader();
                            const decoder = new TextDecoder();
                            let buffer = '';
                            let pendingNativeReasoning = '';
                            let nativeReasoningFlushRaf = null;
                            const applyPendingNativeReasoning = () => {
                                if (!assistantMessage || !pendingNativeReasoning) return;
                                appendAssistantReasoning(assistantMessage, pendingNativeReasoning);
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

                                for (const line of lines) {
                                    const trimmedLine = line.trim();
                                    if (!trimmedLine) continue;

                                    if (trimmedLine.startsWith('data:')) {
                                        const dataStr = trimmedLine.slice(5).trimStart();
                                        if (dataStr === '[DONE]') continue;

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
                                                    assistantMessage = ensureAssistantMessage(content, reasoning);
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
                                                    appendAssistantText(assistantMessage, 'content', content);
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
                            }
                            flushNativeReasoning();
                            if (!chatGuard.hasMeaningful()) {
                                throw new Error('模型结束了流式响应，但没有返回正文或思维内容');
                            }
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
                                    assistantMessage = ensureAssistantMessage(content, reasoning);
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
                                    assistantMessage = ensureAssistantMessage(content, finalReasoning);
                                    if (!continuingAssistantMessage) {
                                        assistantMessage.isReasoningOpen = !(finalReasoning && content);
                                        assistantMessage.isReasoningAutoCollapsed = !!(finalReasoning && content);
                                    } else if (finalReasoning && content) {
                                        collapseNativeReasoning(assistantMessage);
                                    }

                                }
                            }
                            if (!chatGuard.hasMeaningful() || !assistantMessage) {
                                throw new Error('模型返回了空响应，没有正文或思维内容');
                            }
                        }

                        flushStreamAppends();

                        // Style filter (upstream STA1N parity): strip blocked-style
                        // fragments from the finalized assistant body before the
                        // activity journal and usage accounting see it. Hits are
                        // kept as a runtime-only counter on the message.
                        if (assistantMessage && settings.styleFilterEnabled) {
                            const styleFilterHits = [];
                            assistantMessage.content = filterBlockedStyleText(
                                assistantMessage.content, { collect: styleFilterHits });
                            if (styleFilterHits.length) assistantMessage.styleFilterHits = styleFilterHits;
                        }

                        // Activity Journal: final post-processed content length so
                        // we can compare "stream-received chars" vs "actual content
                        // shown to user" in the exported log.  A large drop here
                        // directly pinpoints a post-processing filter stripping the
                        // body (bug2 root-cause).
                        if (assistantMessage) {
                            const finalContent = String(assistantMessage.content || '');
                            const finalReasoning = String(assistantMessage.reasoning || '');
                            requestDiagnostic?.output?.({
                                finalContentChars: finalContent.length,
                                finalReasoningChars: finalReasoning.length
                            });
                        }
                        requestDiagnostic?.usage?.(normalizeApiUsage(responseUsage));
                        requestDiagnostic?.complete(normalizeApiUsage(responseUsage));
                        recordApiUsage(responseUsage, {
                            type: activeToolDepth > 0 ? 'tool_continuation' : 'chat',
                            model: requestModel,
                            detail: activeToolDepth > 0 ? `第 ${activeToolDepth} 次续写` : ''
                        });

                        if (assistantMessage) {
                            // 空正文兜底（2026-08-31）：推理模型 thinking 可能吃光输出预算，
                            // 只出思考没有正文，此时直接在下一条按钮提示用户手动重试，
                            // 不做自动重试。
                            const hasPendingToolCalls = Array.isArray(assistantMessage.toolCalls)
                                && assistantMessage.toolCalls.some(toolCall => toolCall && ['queued', 'running', 'receiving'].includes(toolCall.status));
                            const degenerateEmptyReply = isDegenerateReasoningOnlyReply({
                                content: assistantMessage.content,
                                reasoning: assistantMessage.reasoning,
                                hasPendingToolCalls
                            });
                            if (degenerateEmptyReply) {
                                appendAssistantResponseError(assistantMessage, '模型只输出了思考，没有生成正文，请手动重试');
                                console.warn('[MessageSender] degenerate reply: reasoning without content, user should retry manually');
                                requestDiagnostic?.behavior?.({
                                    name: 'degenerate_empty_reply',
                                    result: 'failed',
                                    meta: {
                                        hasPendingToolCalls: false,
                                        reason: 'reasoning_without_content'
                                    },
                                    chars: String(assistantMessage.reasoning || '').length,
                                    summary: 'reasoning without content → user manual retry'
                                });
                            }
                            generatedAssistantMessageId = degenerateEmptyReply ? null : assistantMessage.id;

                            if (!degenerateEmptyReply && settings.uiTemplateEnabled && settings.uiTemplateMainModelAnalysis) {
                                const uiTemplateUpdateResult = applyMainModelUiTemplateUpdates(assistantMessage, requestModel);
                                requestDiagnostic?.behavior?.({
                                    name: 'ui_template_analysis',
                                    result: uiTemplateUpdateResult?.error ? 'failed' : (uiTemplateUpdateResult?.needsFallback ? 'skipped' : 'ok'),
                                    meta: {
                                        model: requestModel,
                                        mode: 'main_model',
                                        needsFallback: !!uiTemplateUpdateResult?.needsFallback,
                                        hasError: !!uiTemplateUpdateResult?.error
                                    },
                                    summary: uiTemplateUpdateResult?.error ? String(uiTemplateUpdateResult.error).slice(0, 80) : ''
                                });
                                if (uiTemplateUpdateResult?.needsFallback) {
                                    nextTick(() => {
                                        updateUiTemplatesFromChat({ manual: true, targetMessageId: assistantMessage.id });
                                    });
                                }
                            }

                            // Record generation time
                            const duration = Date.now() - generationStartTime;
                            recentGenerationTimes.value.push({
                                id: assistantMessage.id,
                                duration: duration
                            });
                            if (recentGenerationTimes.value.length > 5) {
                                recentGenerationTimes.value.shift();
                            }

                            // -----------------------------
                        }

            } catch (error) {
                requestDiagnostic?.fail(error);
                if (error.name === 'AbortError') {
                    const timedOut = /timed out/i.test(String(error.message || ''));
                    const interruptLabel = timedOut ? '*-- 生成超时 --*' : '*-- 生成已中止 --*';
                    wasCancelled = true;
                    const wasReceiving = isReceiving.value;
                    isGenerating.value = false;
                    isRemoteGenerating.value = false;
                    isThinking.value = false;
                    const lastMessage = chatHistory.value[chatHistory.value.length - 1];
                    if (lastMessage && lastMessage.role === 'assistant' && wasReceiving) {
                        const hasContent = !!(lastMessage.content || '').trim();
                        const hasReasoning = !!(lastMessage.reasoning || '').trim();
                        if (hasContent || hasReasoning) {
                            if (hasContent) {
                                lastMessage.content += '\n\n' + interruptLabel;
                            } else {
                                lastMessage.content = interruptLabel;
                            }
                            lastMessage.shouldAnimate = false;
                            collapseNativeReasoning(lastMessage);
                        } else {
                            chatHistory.value.pop();
                            chatHistory.value.push(createCharacterErrorReply(interruptLabel));
                        }
                    } else {
                        chatHistory.value.push(createCharacterErrorReply(interruptLabel));
                    }
                    // Failure-moment export entry (plan L3-2); user aborts stay silent.
                    if (timedOut) {
                        showToast('生成超时', 'error', 5000, buildDiagnosticsToastAction?.());
                    }
                } else if (continuingAssistantMessage) {
                    const errorMessage = truncateErrorMessage(friendlyNetworkErrorMessage(error, chatUrl)) || '生成失败';
                    appendAssistantResponseError(continuingAssistantMessage, errorMessage);
                    activeToolContinuationHasResponse.value = true;
                    showToast('生成失败', 'error', 5000, buildDiagnosticsToastAction?.());
                } else {
                    const errorMessage = truncateErrorMessage(friendlyNetworkErrorMessage(error, chatUrl)) || '生成失败';
                    chatHistory.value.push(createCharacterErrorReply(errorMessage));
                    showToast('生成失败', 'error', 5000, buildDiagnosticsToastAction?.());
                }
            } finally {
                flushStreamAppends();
                scheduleChatStatsRecompute(0);
                stopDraftPersistence();
                if (assistantMessage) assistantMessage.storageStatus = 'final';
                if (continuationToolCall && continuationToolCall.status === 'continuing') {
                    continuationToolCall.status = 'done';
                }
                collapseActiveNativeReasoning();
                // 存储写入可能被原生事务长期挂起，不能让它继续占住生成锁和读秒 UI。
                // saveChatHistoryNow 自身按队列保证顺序，后续保存仍会排在本次最终快照之后。
                saveChatHistoryNow().catch(error => console.error('Final chat save failed:', error));
                if (!continueAssistantMessageId || activeToolContinuationMessageId.value === continueAssistantMessageId) {
                    activeToolContinuationMessageId.value = null;
                    activeToolContinuationToolCallId.value = null;
                    activeToolContinuationHasResponse.value = false;
                }
                if (abortController.value === generationController) {
                    abortController.value = null;
                }
                if (chatWatchdog) {
                    clearInterval(chatWatchdog);
                    chatWatchdog = null;
                }
                if (waitTimer) {
                    clearInterval(waitTimer);
                    waitTimer = null;
                }
                if (waitHint) waitHint.value = '';
                isGenerating.value = false;
                isReceiving.value = false;
                isThinking.value = false;

                const needsPostGenerationTurns = !wasCancelled
                    && ((settings.uiTemplateEnabled && generatedAssistantMessageId)
                        || memorySettings.enabled);
                const activeToolContinued = !wasCancelled && assistantMessage
                    ? await handleActiveToolCallFromAssistant(assistantMessage, activeToolDepth)
                    : false;
                if (!activeToolContinued) {
                    resetActiveToolResultContext();
                }
                const hasCompletedTurns = !activeToolContinued && needsPostGenerationTurns && buildConversationTurnSnapshot().turns.length > 0;

                if (hasCompletedTurns && settings.uiTemplateEnabled && generatedAssistantMessageId && !settings.uiTemplateMainModelAnalysis) {
                    requestDiagnostic?.behavior?.({
                        name: 'ui_template_analysis',
                        result: 'ok',
                        meta: {
                            model: requestModel,
                            mode: 'fallback_post_chat'
                        }
                    });
                    nextTick(() => {
                        updateUiTemplatesFromChat({ manual: false, targetMessageId: generatedAssistantMessageId });
                    });
                }

                // 记忆提取：在对话正常完成后异步提取记忆（用户取消时不触发）
                if (hasCompletedTurns && memorySettings.enabled) {
                    requestDiagnostic?.behavior?.({
                        name: 'memory_extract',
                        result: 'ok',
                        meta: {
                            mode: 'ledger',
                            enabled: memorySettings.enabled
                        }
                    });
                    nextTick(() => {
                        extractMemoryFromChat();
                    });
                }

                // TTS 自动朗读：正常完成生成时朗读角色回复（P0 系统 TTS）
                if (!wasCancelled && !activeToolContinued && generatedAssistantMessageId
                    && settings.ttsEnabled && settings.ttsAutoPlay) {
                    const ttsTargetIndex = chatHistory.value.findIndex(m => m.id === generatedAssistantMessageId);
                    if (ttsTargetIndex !== -1 && !chatHistory.value[ttsTargetIndex].isError) {
                        requestDiagnostic?.behavior?.({
                            name: 'tts_speak',
                            result: 'ok',
                            chars: String(chatHistory.value[ttsTargetIndex].content || '').length,
                            meta: {
                                engine: settings.ttsEngine || 'system',
                                auto: true
                            }
                        });
                        nextTick(() => { toggleSpeakMessage(ttsTargetIndex); });
                    }
                }
            }
        };

        // generateResponseCore 的网络阶段有完整 catch/finally；这一层兜住更早的上下文构建异常，
        // 确保任何未预期错误都不能把全局生成锁永久留在 true。
        const generateResponse = async (startTime = null, options = {}) => {
            try {
                return await generateResponseCore(startTime, options);
            } catch (error) {
                console.error('Unhandled generation failure:', error);
                if (!isGenerating.value) return;
                stopDraftPersistence();
                if (waitTimer) {
                    clearInterval(waitTimer);
                    waitTimer = null;
                }
                if (abortController.value) {
                    abortSafely(abortController.value, 'Generation failed');
                    abortController.value = null;
                }
                isGenerating.value = false;
                isReceiving.value = false;
                isThinking.value = false;
                activeToolContinuationMessageId.value = null;
                activeToolContinuationToolCallId.value = null;
                activeToolContinuationHasResponse.value = false;
                const message = truncateErrorMessage(error?.message || error) || '生成失败';
                chatHistory.value.push(createCharacterErrorReply(message));
                saveChatHistoryNow().catch(saveError => console.error('Recovery chat save failed:', saveError));
            }
        };

    return { generateResponse };
}
