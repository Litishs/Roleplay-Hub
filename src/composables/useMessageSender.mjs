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
// - The active-tool domain is not spread over the deps bag: it arrives as one
//   object (activeToolsDomain — the continuation state refs and the
//   operations of that domain only, assembled in app.mjs) and is
//   destructured locally right below (AGENTS.md §2.3, locked by
//   tests/tool-domain-deps.test.mjs).
// - The API error helpers (extractApiErrorMessage, formatApiErrorMessage,
//   friendlyNetworkErrorMessage, abortSafely, raceWithTimeout; api-error.mjs
//   since arch slimming C1) and getApiUsagePayload (token-usage-format.mjs
//   since C3) are module imports, not deps keys.

import { nextTick } from 'vue';
import { RPHRequestDiagnostics } from '../modules/request-diagnostics.mjs';
import { extractApiErrorMessage, formatApiErrorMessage, friendlyNetworkErrorMessage, abortSafely, raceWithTimeout } from '../modules/api-error.mjs';
import { getApiUsagePayload } from '../modules/token-usage-format.mjs';
import { resolveRequestTimeouts } from '../modules/runtime-policy.mjs';
import { create as createChatRequestGuard } from '../modules/chat-request-guard.mjs';
import { yieldToUi } from '../modules/utils.mjs';
import { filterBlockedStyleText } from '../modules/style-filter.mjs';
import { stripMemoryCitations } from '../modules/memory-citation.mjs';
import { buildWorldInfoScan } from './send-pipeline/world-info-scan.mjs';
import { buildBaseMessages, applyMessageInjections, buildApiMessages } from './send-pipeline/message-assembly.mjs';
import { planContextTrim, describeHardBoundary } from '../modules/context-governor.mjs';
import { PRESSURE_COMPACTION_TIMEOUT_MS } from '../modules/context-capacity.mjs';
import { buildContextViewerSnapshot as buildContextViewerSnapshotStage } from './send-pipeline/context-viewer-snapshot.mjs';
import { createAssistantStreamSink } from './send-pipeline/assistant-stream-sink.mjs';
import { readChatResponse } from './send-pipeline/chat-response-reader.mjs';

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
        getContextCapacity,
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
        // Steward A2: completed-digest coverage for covered-first eviction
        getCoveredTurnRanges,
        // Capacity gate hooks (plan v2 §4.4): the pressure compaction runner
        // (useRollingSummary) and its fire-and-forget idle variant. Optional —
        // absent hooks simply disable the compaction wait (fail-open only).
        requestPressureCompaction = null,
        maybeIdlePressureCompaction = null,
        // UI template pipeline
        updateUiTemplatesFromChat,
        stripUiTemplateContextInjection,
        stripUiTemplateUpdateBlock,
        buildUiTemplateContextSystemPrompt,
        buildMainModelUiTemplateUpdatePrompt,
        applyMainModelUiTemplateUpdates,
        // active tools: one domain object (assembled in app.mjs) holding the
        // continuation state refs and the operations of that domain only
        activeToolsDomain = {},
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
        throwApiError,
        normalizeApiUsage,
        recordApiUsage,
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
    const {
        // chat state / generation flags
        pendingActiveToolContext,
        activeToolContinuationMessageId,
        activeToolContinuationToolCallId,
        activeToolContinuationHasResponse,
        // tool prompt / result context helpers
        appendActiveToolReminderToLatestUserMessage,
        buildActiveToolSystemPrompt,
        buildActiveToolResultPayload,
        resetActiveToolResultContext,
        promoteActiveToolCallsFromAssistant,
        // late-bound tool queue entry (mutual recursion with useActiveToolPipeline)
        handleActiveToolCallFromAssistant
    } = activeToolsDomain;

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

            // World info scan stage: trigger matching, probability rolls,
            // position grouping and the zero-plaintext trigger summary. The
            // standalone WI budget is gone (plan v2 D1): every surviving entry
            // is injected; the capacity gate yields entries under pressure.
            const worldInfoStage = buildWorldInfoScan({
                entries: worldInfo.value.filter(e => e.enabled !== false),
                worldInfoSettings,
                postprocessedChatContents,
                stickyHistory: chatHistory.value,
                requestDiagnostic
            });
            let { budgetedEntries, droppedEntries, wiGroups } = worldInfoStage;

            // Construct Prompt Parts
            // Message assembly stage: prompt parts + base message list.
            // Wrapped so the capacity gate can re-assemble with trimmed
            // world-info groups (and post-compaction coverage) without
            // duplicating the dependency list. applyMessageInjections
            // consumes pendingActiveToolContext — the stash/restore keeps a
            // re-assembly byte-identical to a first pass.
            const pendingToolContextStash = pendingActiveToolContext.value;
            const assembleMessages = (groups) => {
                pendingActiveToolContext.value = pendingToolContextStash;
                const { messages: baseMessages, safeTargetLimit: limit } = buildBaseMessages({
                    wiGroups: groups,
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
                    getCoveredTurnRanges,
                    postprocessedChatHistory,
                    stripUiTemplateContextInjection,
                    stripUiTemplateUpdateBlock,
                    stripDisabledImageGenContext,
                    stripMemoryCitations
                });
                return applyMessageInjections({
                    messages: baseMessages,
                    wiGroups: groups,
                    safeTargetLimit: limit,
                    buildMainModelUiTemplateUpdatePrompt,
                    appendActiveToolReminderToLatestUserMessage,
                    pendingActiveToolContext,
                    activeToolDepth,
                    buildActiveToolResultPayload,
                    postprocessContextMessages,
                    processRegex
                });
            };
            let messages = assembleMessages(wiGroups);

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

            // --- Capacity gate (plan 上下文容量与软阈值方案 v2 §4.2/§4.3) ---
            // One gate on the FINAL assembled list, per actual API request —
            // tool continuations re-run this whole core, so each continuation
            // passes through here again. Normal zone: untouched send. Pressure
            // zone: yield world-info entries (re-assemble), then wait (≤30s,
            // cancelable) for a pressure compaction of held floors and
            // re-assemble with the refreshed coverage/digest. Hard zone: a
            // readable refusal — never a silent cut of protected blocks.
            const capacity = getContextCapacity();
            const outputReserved = getMaxOutputTokens();
            const governorContext = {
                outputReserved,
                estimateTokens,
                estimateMessagesTokens,
                minProtectedFloors: MIN_CONTEXT_FLOORS,
                compactionAvailable: memorySettings.enabled && typeof requestPressureCompaction === 'function'
            };
            let gatePlan = planContextTrim({ messages, capacityTokens: capacity.tokens, ...governorContext });
            if (gatePlan.zone !== 'normal') {
                const capacityK = Math.round(capacity.tokens / 1024);
                const sourceLabel = capacity.source === 'manual' ? '手动' : (capacity.source === 'auto' ? '自动' : '默认');
                requestDiagnostic?.behavior?.({
                    name: 'context_pressure',
                    result: 'ok',
                    meta: {
                        zone: gatePlan.zone,
                        used: gatePlan.used,
                        capacity: capacity.tokens,
                        source: capacity.source,
                        outputReserved
                    }
                });
                // Yield 1: world-info entries — filter groups by entry
                // identity, re-assemble, re-plan (D1 priority reading).
                if (gatePlan.wiDrop.length > 0) {
                    const droppedSet = new Set(gatePlan.wiDrop.map(item => item.entry));
                    wiGroups = Object.fromEntries(Object.entries(wiGroups).map(([key, groupEntries]) => [
                        key,
                        groupEntries.filter(entry => !droppedSet.has(entry))
                    ]));
                    gatePlan.wiDrop.forEach(item => droppedEntries.push(item.entry));
                    messages = assembleMessages(wiGroups);
                    gatePlan = planContextTrim({ messages, capacityTokens: capacity.tokens, ...governorContext });
                }
                // Yield 2: pressure compaction for held floors (D4: floors
                // only leave once a digest covers them — the re-assemble below
                // picks up both the new coverage and the refreshed digest).
                if (gatePlan.needsCompaction) {
                    if (waitHint) waitHint.value = '记忆整理中…';
                    let compactionOutcome = 'timeout';
                    try {
                        const outcome = await Promise.race([
                            Promise.resolve(requestPressureCompaction({ reason: 'pressure' })),
                            new Promise(resolve => setTimeout(() => resolve({ timedOut: true }), PRESSURE_COMPACTION_TIMEOUT_MS))
                        ]);
                        compactionOutcome = outcome && outcome.timedOut === true ? 'timeout' : 'done';
                    } catch (compactionError) {
                        // Journal-only: the rolling-summary adapter already
                        // toasts/journals the reconcile failure; nothing here
                        // may print request content.
                        compactionOutcome = 'failed';
                    }
                    if (waitHint) waitHint.value = '';
                    requestDiagnostic?.behavior?.({
                        name: 'pressure_compaction',
                        result: compactionOutcome === 'done' ? 'ok' : 'skipped',
                        meta: { outcome: compactionOutcome, heldFloors: gatePlan.heldFloors.length }
                    });
                    messages = assembleMessages(wiGroups);
                    gatePlan = planContextTrim({ messages, capacityTokens: capacity.tokens, ...governorContext });
                }
                // Hard boundary: refuse with a readable, actionable message.
                if (gatePlan.zone === 'hard') {
                    const detail = describeHardBoundary(messages);
                    const protectedParts = [
                        detail.hasFixedSettings ? '固定设定（预设/角色卡/世界书保底）' : '',
                        detail.hasMemoryProducts ? '记忆摘要块' : '',
                        detail.hasLiveWindow ? `最近 ${MIN_CONTEXT_FLOORS} 楼现场窗口` : '',
                        '当前输入'
                    ].filter(Boolean);
                    throw new Error(
                        `上下文容量不足且无法再收缩（估算 ${gatePlan.used} tok > 硬上限 ${gatePlan.hardInputCap} tok）：`
                        + `${protectedParts.join('、')}不可裁剪。请精简输入，或到 设置 → API 连接与服务 → 模型池 校对上下文容量`
                        + `（当前 ${capacityK}K，来源：${sourceLabel}）。`
                    );
                }
                // Pressure fail-open: still above the soft line (held floors
                // uncompacted or compaction unavailable) sends as-is, visible.
                if (gatePlan.used > gatePlan.softLimit) {
                    requestDiagnostic?.behavior?.({
                        name: 'context_pressure',
                        result: 'skipped',
                        meta: {
                            phase: 'send_with_pressure',
                            used: gatePlan.used,
                            softLimit: gatePlan.softLimit,
                            heldFloors: gatePlan.heldFloors.length
                        }
                    });
                }
            }
            const gateInputTokens = Math.max(0, gatePlan.used - outputReserved);

            // Pre-calculate trigger keyword floors via the scan stage
            const floorInfo = worldInfoStage.buildFloorInfo({ postprocessedChatHistory });
            const getWorldInfoTriggerText = (entry) => worldInfoStage.getWorldInfoTriggerText(entry, floorInfo);

            // Context Viewer snapshot stage: message-level World Info injections.
            // Deferred one tick: it walks every message and runs highlight
            // regexes, which must not delay the request the user is waiting on.
            const buildContextViewerSnapshot = () => buildContextViewerSnapshotStage({
                messages,
                budgetedEntries,
                droppedEntries,
                floorInfo,
                getWorldInfoTriggerText,
                isRoleMemoryContextContent,
                isVectorMemoryRecallContent,
                lastContextMessages,
                lastTriggeredWorldInfos
            });
            setTimeout(buildContextViewerSnapshot, 0);

            // Request copy: image descriptions join here only, then the
            // scheme-2 anti-degenerate reminder rides on the last user message.
            const apiMessages = buildApiMessages({ messages, appendMessageImageDescriptions });

            let generatedAssistantMessageId = null;
            let assistantMessage = null;
            let continuingAssistantMessage = continuationTargetMessage;
            let responseUsage = null;

            // Assistant stream sink: message creation + streamed append
            // machinery (batching, continuation join, active-tool capture).
            const sink = createAssistantStreamSink({
                settings,
                isReceiving,
                chatHistory,
                currentCharacter,
                activeToolContinuationHasResponse,
                promoteActiveToolCallsFromAssistant,
                startDraftPersistence,
                continuingAssistantMessage,
                continuationToolCallId
            });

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
                                // Capacity guidance (plan v2 §4.2): a window/length
                                // class rejection usually means the capacity setting
                                // (or the 256K default) is bigger than the real
                                // window. Point the user at the knob; unmatched
                                // errors keep the plain passthrough.
                                if (/context length|maximum context|context_length|too many tokens|token limit|prompt is too long|reduce the length/i.test(String(detailText || ''))) {
                                    const capacity = getContextCapacity();
                                    const sourceLabel = capacity.source === 'manual' ? '手动' : (capacity.source === 'auto' ? '自动' : '默认');
                                    throw new Error(
                                        `供应商拒绝了请求：${detailText}\n\n这通常是上下文容量超过模型真实窗口。当前容量 `
                                        + `${Math.round(capacity.tokens / 1024)}K（来源：${sourceLabel}），`
                                        + `请到 设置 → API 连接与服务 → 模型池 编辑该模型并校对「上下文容量」。`
                                    );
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

                        // Response reading stage: SSE chunk loop or
                        // JSON / forced-SSE text into the assistant sink.
                        const contentType = response.headers.get('content-type');
                        const { isStream: responseWasStreamed, responseUsage: readerUsage } = await readChatResponse({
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
                        });
                        responseUsage = readerUsage;
                        assistantMessage = sink.current;
                        if (responseWasStreamed && !chatGuard.hasMeaningful()) {
                            throw new Error('模型结束了流式响应，但没有返回正文或思维内容');
                        }
                        if (!responseWasStreamed && (!chatGuard.hasMeaningful() || !assistantMessage)) {
                            throw new Error('模型返回了空响应，没有正文或思维内容');
                        }

                        sink.flushStreamAppends();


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
                            // M5-D2: the cache-adaptive streak keys on the
                            // provider that actually served this request.
                            providerId: chatProviderForRequest?.providerId || '',
                            detail: activeToolDepth > 0 ? `第 ${activeToolDepth} 次续写` : '', durationMs: Date.now() - generationStartTime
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
                sink.flushStreamAppends();
                scheduleChatStatsRecompute(0);
                stopDraftPersistence();
                if (assistantMessage) assistantMessage.storageStatus = 'final';
                sink.finalizeContinuation();
                collapseActiveNativeReasoning();
                // 存储写入可能被原生事务长期挂起，不能让它继续占住生成锁和读秒 UI。
                // saveChatHistoryNow 自身按队列保证顺序，后续保存仍会排在本次最终快照之后。
                saveChatHistoryNow().catch(error => console.error('Final chat save failed:', error));
                // Clear the continuation state unless a newer generation owns it. A
                // user stop has already nulled the message id (markActiveToolInlineWorkCancelled)
                // and the flush above may have re-raised the has-response flag over that.
                if (!continueAssistantMessageId || !activeToolContinuationMessageId.value || activeToolContinuationMessageId.value === continueAssistantMessageId) {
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

                // Idle pressure prediction (plan v2 §4.4): if this turn's input
                // plus the fresh output crosses the soft line, compact in the
                // background now so the NEXT send doesn't stall on the pre-send
                // wait. Fire-and-forget; failures land in the journal via the
                // rolling-summary adapter.
                if (!wasCancelled && typeof maybeIdlePressureCompaction === 'function') {
                    const outputTokens = Number(normalizeApiUsage(responseUsage)?.outputTokens) || 0;
                    nextTick(() => {
                        maybeIdlePressureCompaction({
                            inputTokens: gateInputTokens,
                            outputTokens,
                            reason: 'idle'
                        });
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
