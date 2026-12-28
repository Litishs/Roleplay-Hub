// Behavior tests for the chat send pipeline (useMessageSender.generateResponse).
//
// These tests drive the real composable with a full deps fixture, a mocked
// global fetch and fake SSE / JSON responses (no network, no real timers).
// They lock the CURRENT behavior of generateResponseCore stage by stage so
// the planned structural split (audit 2026-11-27 #7) cannot drift semantics:
// retry/backoff, streaming chunk reading, tool continuation, post-processing
// (UI templates / memory) and diagnostics accounting.
//
// Stage-module extraction must keep every assertion here green unchanged.

import test from 'node:test';
import assert from 'node:assert/strict';
import { reactive, ref } from 'vue';
import { useMessageSender } from '../src/composables/useMessageSender.mjs';
import { RPHubCardUtils } from '../src/modules/card-utils.mjs';
import { RPHRequestDiagnostics } from '../src/modules/request-diagnostics.mjs';

const realSetTimeout = globalThis.setTimeout;
const realClearTimeout = globalThis.clearTimeout;

// Fast-clock: keep every timer callback but clamp delays so retry backoff
// (800ms/1600ms), the stream flush batching (50ms) and yieldToUi (rAF) do not
// slow the suite. setInterval is left real — the watchdog is cleared in the
// pipeline's finally block.
async function withFastTimers(run) {
    globalThis.setTimeout = (cb, ms, ...args) => realSetTimeout(cb, Math.min(ms || 0, 1), ...args);
    globalThis.requestAnimationFrame = (cb) => realSetTimeout(() => cb(Date.now()), 1);
    globalThis.cancelAnimationFrame = (handle) => realClearTimeout(handle);
    try {
        return await run();
    } finally {
        globalThis.setTimeout = realSetTimeout;
        delete globalThis.requestAnimationFrame;
        delete globalThis.cancelAnimationFrame;
    }
}

// --- fake HTTP responses -------------------------------------------------

const encoder = new TextEncoder();
const sseFrame = (obj) => encoder.encode(`data: ${JSON.stringify(obj)}\n\n`);
const DONE_FRAME = encoder.encode('data: [DONE]\n\n');

function sseResponse(chunks, { status = 200 } = {}) {
    const stream = new ReadableStream({
        start(controller) {
            for (const chunk of chunks) controller.enqueue(chunk);
            controller.close();
        }
    });
    return {
        ok: status >= 200 && status < 300,
        status,
        headers: { get: (key) => (String(key).toLowerCase() === 'content-type' ? 'text/event-stream' : null) },
        text: async () => chunks.map((c) => new TextDecoder().decode(c)).join(''),
        body: { getReader: () => stream.getReader() }
    };
}

// Models a server that streams SSE over a keep-alive connection and never
// terminates the body (no length/chunked end, no connection close): frames are
// served, then read() parks until the reader is cancelled.
function sseResponseOpen(chunks) {
    const queue = [...chunks];
    let parked = null;
    const read = () => {
        if (queue.length) return Promise.resolve({ done: false, value: queue.shift() });
        return new Promise((resolve) => { parked = resolve; });
    };
    const cancel = async () => {
        if (parked) {
            const resolve = parked;
            parked = null;
            resolve({ done: true, value: undefined });
        }
    };
    return {
        ok: true,
        status: 200,
        headers: { get: (key) => (String(key).toLowerCase() === 'content-type' ? 'text/event-stream' : null) },
        text: async () => chunks.map((c) => new TextDecoder().decode(c)).join(''),
        body: { getReader: () => ({ read, cancel }) }
    };
}

function jsonResponse(payload, { status = 200 } = {}) {
    const text = JSON.stringify(payload);
    return {
        ok: status >= 200 && status < 300,
        status,
        headers: { get: (key) => (String(key).toLowerCase() === 'content-type' ? 'application/json' : null) },
        text: async () => text,
        body: null
    };
}

// An HTTP error status with an (optional) plain-text body. Empty-body 5xx is
// retryable; a body carrying a structured API error is terminal (isApiError).
const errorResponse = (status, bodyText = '') => ({
    ok: false,
    status,
    headers: { get: () => 'application/json' },
    text: async () => bodyText,
    body: null
});

// --- fixtures ------------------------------------------------------------

const CHARACTER = { id: 'char-1', name: '星澜', first_mes: '晚上好，旅行者。', mes_example: '', storyDirector: '' };
const USER = { name: '测试者' };

const userMsg = (content, id = `u-${Math.random().toString(36).slice(2, 8)}`) => ({ id, role: 'user', name: USER.name, content });
const assistantMsg = (content, id = `a-${Math.random().toString(36).slice(2, 8)}`) => ({ id, role: 'assistant', name: CHARACTER.name, content, reasoning: '' });

function createHarness(options = {}) {
    const calls = {
        toasts: [],
        fetches: [],
        responses: [],
        recordApiUsage: [],
        balanceChecks: [],
        errorReplies: [],
        responseErrors: [],
        handleActiveTool: [],
        updateUiTemplates: [],
        applyMainModel: [],
        speak: [],
        draftStarts: [],
        saves: 0,
        resetActiveTool: 0,
        statsRecompute: 0,
        collapses: 0,
        extractMemory: 0
    };

    const state = {
        settings: reactive({
            stream: true,
            temperature: 0.8,
            reasoningEffort: '',
            styleFilterEnabled: false,
            uiTemplateEnabled: true,
            uiTemplateMainModelAnalysis: false,
            ttsEnabled: false,
            ttsAutoPlay: false,
            ...(options.settings || {})
        }),
        chatHistory: ref(options.chatHistory || [assistantMsg(CHARACTER.first_mes, 'greet-1'), userMsg('今晚去哪里冒险？', 'u-1')]),
        currentCharacter: ref(options.character === undefined ? { ...CHARACTER } : options.character),
        worldInfo: ref(options.worldInfo || []),
        worldInfoSettings: reactive({ scanDepth: 2, maxDepth: 0, ...(options.worldInfoSettings || {}) }),
        memorySettings: reactive({ enabled: false, keepFloors: 10, ...(options.memorySettings || {}) }),
        memorySummaries: ref({ short: null, long: null }),
        presets: ref([]),
        presetGroups: ref([{ id: 'default', enabled: true }]),
        user: { ...USER },
        isGenerating: ref(false),
        isReceiving: ref(false),
        isThinking: ref(false),
        isRemoteGenerating: ref(false),
        abortController: ref(null),
        currentWaitTime: ref('0.0'),
        waitHint: ref(''),
        recentGenerationTimes: ref([]),
        lastContextMessages: ref([]),
        lastTriggeredWorldInfos: ref([]),
        pendingActiveToolContext: ref(''),
        activeToolContinuationMessageId: ref(null),
        activeToolContinuationToolCallId: ref(null),
        activeToolContinuationHasResponse: ref(false)
    };

    const fetchQueue = options.fetchResponses || [];

    const deps = {
        // chat state / generation flags
        abortController: state.abortController,
        chatHistory: state.chatHistory,
        appendMessageImageDescriptions: (_message, content) => content,
        isGenerating: state.isGenerating,
        isReceiving: state.isReceiving,
        isRemoteGenerating: state.isRemoteGenerating,
        isThinking: state.isThinking,
        lastContextMessages: state.lastContextMessages,
        lastTriggeredWorldInfos: state.lastTriggeredWorldInfos,
        recentGenerationTimes: state.recentGenerationTimes,
        currentWaitTime: state.currentWaitTime,
        waitHint: state.waitHint,
        // persona / character / settings / presets
        user: state.user,
        settings: state.settings,
        currentCharacter: state.currentCharacter,
        buildUserInfoPrompt: () => '[UserInfo] 测试者信息',
        getCurrentCharacterPrompt: () => '你是星澜，一位魔法向导。',
        syncChatModelFromPresets: () => options.requestModel === undefined ? 'test-model' : options.requestModel,
        presets: state.presets,
        presetGroups: state.presetGroups,
        normalizePreset: (p) => p,
        estimateTokens: (text) => Math.ceil(String(text || '').length / 4),
        estimateMessagesTokens: (messages) => (messages || []).reduce((sum, m) => sum + Math.ceil(String(m?.content || '').length / 4), 0),
        getMaxOutputTokens: () => options.maxOutputTokens || 1024,
        // world info / context assembly (worldInfoSettings is a reactive
        // object, NOT a ref — the pipeline reads its properties directly)
        worldInfo: state.worldInfo,
        worldInfoSettings: state.worldInfoSettings,
        getContextCapacity: () => ({ tokens: options.capacityTokens || 262144, source: options.capacitySource || "default" }),
        MIN_CONTEXT_FLOORS: 2,
        buildConversationTurnSnapshot: (messages) => ({ turns: messages ? [] : (options.finalTurns || []) }),
        postprocessContextMessages: (messages) => messages,
        getPostprocessedChatMessages: (history) => history,
        processRegex: (content) => content,
        stripDisabledImageGenContext: (content) => content,
        // memory
        memorySummaries: state.memorySummaries,
        memorySettings: state.memorySettings,
        isVectorMemoryRecallContent: () => false,
        isRoleMemoryContextContent: () => false,
        extractMemoryFromChat: () => { calls.extractMemory += 1; },
        buildMemoryContextForPrompt: () => '',
        getLastMemoryRecallStats: () => ({ count: 0, chars: 0 }),
        // UI template pipeline
        updateUiTemplatesFromChat: (opts) => { calls.updateUiTemplates.push(opts); },
        stripUiTemplateContextInjection: (text) => text,
        stripUiTemplateUpdateBlock: (text) => text,
        buildUiTemplateContextSystemPrompt: () => '',
        buildMainModelUiTemplateUpdatePrompt: () => '',
        applyMainModelUiTemplateUpdates: (message, model) => {
            calls.applyMainModel.push({ messageId: message?.id, model });
            return options.applyMainModelResult || {};
        },
        // active tools: the one domain object useMessageSender takes
        activeToolsDomain: {
            pendingActiveToolContext: state.pendingActiveToolContext,
            activeToolContinuationMessageId: state.activeToolContinuationMessageId,
            activeToolContinuationToolCallId: state.activeToolContinuationToolCallId,
            activeToolContinuationHasResponse: state.activeToolContinuationHasResponse,
            appendActiveToolReminderToLatestUserMessage: (messages) => messages,
            buildActiveToolSystemPrompt: () => '',
            buildActiveToolResultPayload: () => '',
            resetActiveToolResultContext: () => { calls.resetActiveTool += 1; },
            promoteActiveToolCallsFromAssistant: () => { },
            handleActiveToolCallFromAssistant: async (message, depth) => {
                calls.handleActiveTool.push({ messageId: message?.id, depth });
                return options.activeToolContinued || false;
            }
        },
        // rendering / message formatting helpers
        extractNativeReasoning: RPHubCardUtils.extractNativeReasoning,
        collapseNativeReasoning: () => { calls.collapses += 1; },
        collapseActiveNativeReasoning: () => { calls.collapses += 1; },
        createCharacterErrorReply: (content) => {
            const reply = { id: `err-${calls.errorReplies.length}`, role: 'assistant', isError: true, content, storageStatus: 'final' };
            calls.errorReplies.push(reply);
            return reply;
        },
        appendAssistantResponseError: (message, text) => {
            message.responseError = text;
            calls.responseErrors.push(text);
        },
        toggleSpeakMessage: (index) => { calls.speak.push(index); },
        // API request helpers
        // (arch slimming C1) extractApiErrorMessage, formatApiErrorMessage,
        // friendlyNetworkErrorMessage, abortSafely and raceWithTimeout are
        // module imports in the sender now, so they no longer arrive as
        // stubbed deps — the real implementations run in these tests.
        getChatProvider: () => ({ providerId: 'prov-1', apiUrl: 'https://api.test/v1', apiKey: options.apiKey === undefined ? 'sk-test' : options.apiKey }),
        getChatProviderEndpoint: (path) => `https://api.test/v1/${path}`,
        getProviderDisplayName: (providerId) => String(providerId),
        throwApiError: (message) => {
            const error = new Error(message);
            error.isApiError = true;
            throw error;
        },
        normalizeApiUsage: (usage) => usage,
        recordApiUsage: (usage, meta) => { calls.recordApiUsage.push({ usage, meta }); },
        confirmBalanceAllowsRequest: async (...args) => {
            calls.balanceChecks.push(args);
            return options.balanceAllows === undefined ? true : options.balanceAllows;
        },
        // app.mjs orchestration
        saveChatHistoryNow: async () => { calls.saves += 1; },
        startDraftPersistence: (message) => { calls.draftStarts.push(message); },
        stopDraftPersistence: () => { },
        scheduleChatStatsRecompute: () => { calls.statsRecompute += 1; },
        showToast: (message, type) => { calls.toasts.push({ message, type }); },
        getCurrentChatStorageScopeId: () => 'chat-scope-1',
        buildDiagnosticsToastAction: () => null
    };

    const installFetch = () => {
        globalThis.fetch = async (url, init) => {
            calls.fetches.push({ url, init });
            const next = fetchQueue.shift();
            if (!next) throw new TypeError('fetch mock queue is empty');
            // Entries may be a response, a thrown Error (network failure) or a
            // (url, init) => response factory (needed to reach init.signal).
            if (next instanceof Error) throw next;
            return await (typeof next === 'function' ? next(url, init) : next);
        };
    };

    // The pipeline legitimately logs structured metadata (World Info trigger
    // log, degenerate-reply warning). Capture instead of relaying it through
    // the test runner's stdout pipe — the console-privacy contract has its own
    // dedicated text-assertion test file, and assertions here can inspect the
    // captured lines if needed.
    const captureConsole = () => {
        const original = {};
        calls.console = calls.console || [];
        for (const method of ['log', 'warn', 'error', 'groupCollapsed', 'groupEnd']) {
            original[method] = console[method];
            console[method] = (...args) => {
                calls.console.push({ method, text: args.map((a) => String(a)).join(' ') });
            };
        }
        return () => {
            for (const method of Object.keys(original)) console[method] = original[method];
        };
    };

    // Diagnostics assertions go through the journal's public API (getLatest /
    // clear) — the frozen RPHRequestDiagnostics export cannot be patched.

    const run = async (generateOptions = {}) => {
        installFetch();
        const restoreConsole = captureConsole();
        const { generateResponse } = useMessageSender(deps);
        try {
            await generateResponse(options.startTime || null, generateOptions);
        } finally {
            restoreConsole();
            globalThis.fetch = undefined;
        }
        return { calls, state };
    };

    return { calls, state, run, deps };
}

const lastAssistant = (state) => {
    const history = state.chatHistory.value;
    return [...history].reverse().find((m) => m.role === 'assistant');
};

const requestPayload = (calls, index = 0) => JSON.parse(calls.fetches[index].init.body);

// --- guards ---------------------------------------------------------------

test('send pipeline guards: missing model, missing character and a busy generator short-circuit', async () => {
    await withFastTimers(async () => {
        const noModel = createHarness({ requestModel: '' });
        const r1 = await noModel.run();
        assert.equal(r1.calls.fetches.length, 0);
        assert.deepEqual(r1.calls.toasts, [{ message: '请先在设置中选择聊天模型', type: 'error' }]);
        assert.equal(r1.state.isGenerating.value, false);

        const noCharacter = createHarness({ character: null });
        const r2 = await noCharacter.run();
        assert.equal(r2.calls.fetches.length, 0);
        assert.deepEqual(r2.calls.toasts, [{ message: '请先选择一个角色', type: 'error' }]);

        const busy = createHarness();
        busy.state.isGenerating.value = true;
        const r3 = await busy.run();
        assert.equal(r3.calls.fetches.length, 0);
        assert.equal(r3.state.isGenerating.value, true, 'busy state is left untouched');
    });
});

// --- streaming ------------------------------------------------------------

test('streaming SSE reply accumulates reasoning and content into one assistant message', async () => {
    await withFastTimers(async () => {
        const harness = createHarness({
            fetchResponses: [
                sseResponse([
                    sseFrame({ choices: [{ delta: {} }] }),
                    sseFrame({ choices: [{ delta: { reasoning_content: '先想一想' } }] }),
                    sseFrame({ choices: [{ delta: { content: '去' } }] }),
                    sseFrame({ choices: [{ delta: { content: '北境' } }] }),
                    sseFrame({ choices: [{ delta: {} }], usage: { prompt_tokens: 10, completion_tokens: 5 } }),
                    DONE_FRAME
                ])
            ]
        });
        const { calls, state } = await harness.run();

        assert.equal(calls.fetches.length, 1);
        assert.equal(calls.fetches[0].url, 'https://api.test/v1/chat/completions');
        assert.equal(calls.fetches[0].init.method, 'POST');
        assert.equal(calls.fetches[0].init.headers.Authorization, 'Bearer sk-test');

        // exactly one new assistant message, streamed chunks joined in order
        const assistant = lastAssistant(state);
        assert.equal(assistant.content, '去北境');
        assert.equal(assistant.reasoning, '先想一想');
        assert.equal(assistant.role, 'assistant');
        assert.equal(assistant.name, CHARACTER.name);
        assert.equal(assistant.storageStatus, 'final');

        // thinking flag settles back to false once content arrives
        assert.equal(state.isThinking.value, false);
        assert.ok(calls.collapses >= 1, 'native reasoning is collapsed after content arrives');
        assert.equal(state.isGenerating.value, false);
        assert.equal(state.isReceiving.value, false);

        // usage from the stream is recorded
        assert.equal(calls.recordApiUsage.length, 1);
        assert.deepEqual(calls.recordApiUsage[0].usage, { prompt_tokens: 10, completion_tokens: 5 });
        // M5-D2: the meta now carries the serving provider id (cache streak key).
        const meta = calls.recordApiUsage[0].meta;
        assert.deepEqual({ ...meta, durationMs: undefined }, { type: 'chat', model: 'test-model', providerId: 'prov-1', detail: '', durationMs: undefined });
        assert.ok(Number.isFinite(meta.durationMs) && meta.durationMs >= 0, '2026-12-28: durationMs feeds the 用量信息 speed label');
        assert.deepEqual(calls.toasts, [], 'no error toasts on the happy path');
        assert.equal(calls.saves >= 1, true, 'chat history persisted in finally');
    });
});

test('stream completion: [DONE] finishes the generation even when the server keeps the connection open', async () => {
    await withFastTimers(async () => {
        const harness = createHarness({
            fetchResponses: [sseResponseOpen([
                sseFrame({ choices: [{ delta: { content: '好' } }] }),
                DONE_FRAME
            ])]
        });
        // Regression guard for the 2026-11-29 device hang: an OpenAI-compatible
        // relay that answers over a keep-alive connection without terminating
        // the body after data: [DONE] must not park reader.read() forever - the
        // generation has to complete on the terminal marker.
        const hung = new Promise((_, reject) => realSetTimeout(
            () => reject(new Error('generation hung after [DONE] (connection left open)')),
            2000
        ));
        const { state } = await Promise.race([harness.run(), hung]);
        const assistant = lastAssistant(state);
        assert.equal(assistant.content, '好');
        assert.equal(state.isGenerating.value, false);
        assert.equal(state.isReceiving.value, false);
    });
});

test('streaming request payload carries model, sampling params and the anti-degenerate reminder on the last user message', async () => {
    await withFastTimers(async () => {
        const harness = createHarness({
            settings: { reasoningEffort: 'high' },
            fetchResponses: [sseResponse([sseFrame({ choices: [{ delta: { content: '好' } }] }), DONE_FRAME])]
        });
        const { calls } = await harness.run();
        const payload = requestPayload(calls);
        assert.equal(payload.model, 'test-model');
        assert.equal(payload.stream, true);
        assert.deepEqual(payload.stream_options, { include_usage: true });
        assert.equal(payload.temperature, 0.8);
        assert.equal(payload.max_tokens, 1024);
        assert.equal(payload.reasoning_effort, 'high');

        // context assembly shape: system prompt first, character prelude as a
        // user message, then the persisted history (greeting + latest user turn)
        assert.equal(payload.messages[0].role, 'system');
        assert.ok(payload.messages[0].content.includes('[Style Priority]'));
        assert.ok(payload.messages[0].content.includes('[UserInfo] 测试者信息'));
        const prelude = payload.messages.find((m) => String(m.content).startsWith('[Character]'));
        assert.ok(prelude, 'character prelude message present');
        assert.ok(prelude.content.includes('你是星澜，一位魔法向导。'));

        const greeting = payload.messages.find((m) => m.content === CHARACTER.first_mes);
        assert.ok(greeting, 'greeting is part of the context exactly once');
        assert.equal(payload.messages.filter((m) => m.content === CHARACTER.first_mes).length, 1);

        const latestUser = payload.messages[payload.messages.length - 1];
        assert.equal(latestUser.role, 'user');
        assert.equal(latestUser.name, USER.name);
        assert.ok(latestUser.content.includes('今晚去哪里冒险？'));
        assert.ok(latestUser.content.includes('请在思考之后输出角色的正文回复'), 'scheme-2 anti-degenerate reminder rides on the request copy only');

        // the persisted history is untouched by the reminder
        const historyUser = harness.state.chatHistory.value.find((m) => m.id === 'u-1');
        assert.equal(historyUser.content, '今晚去哪里冒险？');
    });
});

test('non-streaming JSON reply creates the assistant message and closes thinking state', async () => {
    await withFastTimers(async () => {
        const harness = createHarness({
            settings: { stream: false },
            fetchResponses: [
                jsonResponse({
                    choices: [{ message: { role: 'assistant', content: '北境的雪夜。', reasoning_content: '推演路线' } }],
                    usage: { prompt_tokens: 7, completion_tokens: 9 }
                })
            ]
        });
        const { calls, state } = await harness.run();
        const payload = requestPayload(calls);
        assert.equal(payload.stream, false);
        assert.equal(payload.stream_options, undefined);

        const assistant = lastAssistant(state);
        assert.equal(assistant.content, '北境的雪夜。');
        assert.equal(assistant.reasoning, '推演路线');
        // reasoning + content both present → reasoning panel auto-collapsed
        assert.equal(assistant.isReasoningOpen, false);
        assert.equal(assistant.isReasoningAutoCollapsed, true);
        assert.equal(state.isThinking.value, false);
        assert.deepEqual(calls.recordApiUsage[0].usage, { prompt_tokens: 7, completion_tokens: 9 });
    });
});

test('non-streaming body in SSE format falls back to manual SSE parsing', async () => {
    await withFastTimers(async () => {
        const frames = `data: ${JSON.stringify({ choices: [{ delta: { reasoning_content: '分步思考' } }] })}\n\n`
            + `data: ${JSON.stringify({ choices: [{ delta: { content: '雪' } }] })}\n\n`
            + `data: ${JSON.stringify({ choices: [{ delta: { content: '原' } }] })}\n\n`
            + 'data: [DONE]\n\n';
        const forced = {
            ok: true,
            status: 200,
            headers: { get: (key) => (String(key).toLowerCase() === 'content-type' ? 'text/event-stream' : null) },
            text: async () => frames,
            body: null
        };
        const harness = createHarness({ settings: { stream: false }, fetchResponses: [forced] });
        const { calls, state } = await harness.run();

        const assistant = lastAssistant(state);
        assert.equal(assistant.content, '雪原');
        assert.equal(assistant.reasoning, '分步思考');
        assert.equal(calls.fetches.length, 1);
    });
});

test('empty stream without meaningful output fails with the empty-stream error bubble', async () => {
    await withFastTimers(async () => {
        const harness = createHarness({
            fetchResponses: [sseResponse([DONE_FRAME])]
        });
        const { calls, state } = await harness.run();
        const history = state.chatHistory.value;
        const errorBubble = history[history.length - 1];
        assert.equal(errorBubble.isError, true);
        assert.equal(errorBubble.content, '模型结束了流式响应，但没有返回正文或思维内容');
        assert.deepEqual(calls.toasts, [{ message: '生成失败', type: 'error' }]);
        assert.equal(state.isGenerating.value, false);
    });
});

// --- degenerate reasoning-only reply ---------------------------------------

test('degenerate reasoning-only reply flags manual retry and skips post-generation hooks', async () => {
    await withFastTimers(async () => {
        const harness = createHarness({
            fetchResponses: [
                sseResponse([
                    sseFrame({ choices: [{ delta: { reasoning_content: '整段都是思考' } }] }),
                    DONE_FRAME
                ])
            ]
        });
        const { calls, state } = await harness.run();

        const assistant = lastAssistant(state);
        assert.equal(assistant.content, '');
        assert.equal(assistant.reasoning, '整段都是思考');
        assert.equal(assistant.responseError, '模型只输出了思考，没有生成正文，请手动重试');

        // generatedAssistantMessageId stays null → UI template + TTS skipped
        assert.deepEqual(calls.updateUiTemplates, []);
        assert.deepEqual(calls.applyMainModel, []);
        assert.deepEqual(calls.speak, []);
        // generation time is still recorded for the reply that came back
        assert.equal(state.recentGenerationTimes.value.length, 1);
        assert.equal(state.recentGenerationTimes.value[0].duration >= 0, true);
        assert.deepEqual(calls.toasts, [], 'degenerate reply is a visible inline error, not a toast');
    });
});

// --- context assembly -------------------------------------------------------

test('CoT blocks are stripped from history floors sent to the model', async () => {
    await withFastTimers(async () => {
        const harness = createHarness({
            chatHistory: [
                assistantMsg(CHARACTER.first_mes, 'greet-1'),
                userMsg('<think>不发送的内部独白</think>问题正文：魔剑在哪？', 'u-1')
            ],
            fetchResponses: [sseResponse([sseFrame({ choices: [{ delta: { content: '好' } }] }), DONE_FRAME])]
        });
        const { calls } = await harness.run();
        const payload = requestPayload(calls);
        const historyUser = payload.messages[payload.messages.length - 1];
        assert.ok(historyUser.content.includes('问题正文：魔剑在哪？'));
        assert.ok(!historyUser.content.includes('不发送的内部独白'), 'inline <think> block never leaves the device');
    });
});

test('world info entries matching the recent floors are injected into the request', async () => {
    await withFastTimers(async () => {
        const harness = createHarness({
            chatHistory: [
                assistantMsg(CHARACTER.first_mes, 'greet-1'),
                userMsg('传说中的魔剑最后出现在哪里？', 'u-1')
            ],
            worldInfo: [
                {
                    keys: ['魔剑'], content: '魔剑深埋寒渊之底。', position: 'at_depth', depth: 2,
                    order: 3, enabled: true, comment: '魔剑设定'
                },
                { keys: ['不会出现的关键词'], content: '不应注入。', position: 'at_depth', order: 1, enabled: true, comment: '无关条目' }
            ],
            fetchResponses: [sseResponse([sseFrame({ choices: [{ delta: { content: '好' } }] }), DONE_FRAME])]
        });
        const { calls } = await harness.run();
        const payload = requestPayload(calls);
        const injected = payload.messages.find((m) => String(m.content).includes('魔剑深埋寒渊之底'));
        assert.ok(injected, 'triggered entry content is injected');
        assert.ok(injected.content.includes('[魔剑设定]'), 'entry comment labels the injection');
        assert.ok(!payload.messages.some((m) => String(m.content).includes('不应注入')), 'untriggered entry stays out');
    });
});

// --- retry / backoff --------------------------------------------------------

const OK_STREAM = () => sseResponse([sseFrame({ choices: [{ delta: { content: '好' } }] }), DONE_FRAME]);

test('empty-body 5xx is retried and a later success still completes the turn', async () => {
    await withFastTimers(async () => {
        const harness = createHarness({
            fetchResponses: [errorResponse(502), errorResponse(500), OK_STREAM()]
        });
        const { calls, state } = await harness.run();
        assert.equal(calls.fetches.length, 3, 'three attempts: 502, 500 then success');
        const assistant = lastAssistant(state);
        assert.equal(assistant.content, '好');
        assert.deepEqual(calls.toasts, []);
        assert.equal(calls.recordApiUsage.length, 1);
    });
});

test('a structured API error body throws immediately without consuming retries', async () => {
    await withFastTimers(async () => {
        const harness = createHarness({
            fetchResponses: [
                errorResponse(500, JSON.stringify({ error: { message: '上游模型不存在', status: 500 } })),
                OK_STREAM()
            ]
        });
        const { calls, state } = await harness.run();
        assert.equal(calls.fetches.length, 1, 'isApiError short-circuits the retry loop');
        const history = state.chatHistory.value;
        const errorBubble = history[history.length - 1];
        assert.equal(errorBubble.isError, true);
        assert.ok(errorBubble.content.includes('上游模型不存在'), 'the provider error message reaches the user verbatim');
    });
});

test('exhausted empty-body 5xx attempts surface the formatted status error', async () => {
    await withFastTimers(async () => {
        const harness = createHarness({
            fetchResponses: [errorResponse(500), errorResponse(500), errorResponse(500)]
        });
        const { calls, state } = await harness.run();
        assert.equal(calls.fetches.length, 3, 'CHAT_MAX_ATTEMPTS = 3');
        const history = state.chatHistory.value;
        const errorBubble = history[history.length - 1];
        assert.equal(errorBubble.isError, true);
        assert.ok(errorBubble.content.includes('API Error: 500'), 'formatted status error shown after the last attempt');
        assert.deepEqual(calls.toasts, [{ message: '生成失败', type: 'error' }]);
    });
});

test('429 on the final attempt throws the dedicated rate-limit message', async () => {
    await withFastTimers(async () => {
        const harness = createHarness({
            fetchResponses: [errorResponse(429), errorResponse(429), errorResponse(429)]
        });
        const { calls, state } = await harness.run();
        assert.equal(calls.fetches.length, 3);
        const history = state.chatHistory.value;
        const errorBubble = history[history.length - 1];
        assert.ok(errorBubble.content.includes('请求过于频繁（429）'), 'friendly 429 banner');
        assert.ok(errorBubble.content.includes('API Error: 429'), 'the formatted status detail rides along when the body is empty');
    });
});

test('402 / insufficient-balance responses are terminal after a single attempt', async () => {
    await withFastTimers(async () => {
        const harness = createHarness({
            fetchResponses: [errorResponse(402, 'insufficient balance for this account'), OK_STREAM()]
        });
        const { calls, state } = await harness.run();
        assert.equal(calls.fetches.length, 1, 'billing errors do not retry');
        const history = state.chatHistory.value;
        const errorBubble = history[history.length - 1];
        assert.ok(errorBubble.content.includes('当前供应商余额不足'));
    });
});

test('a non-402 4xx with a balance keyword in the body is also treated as a billing error', async () => {
    await withFastTimers(async () => {
        const harness = createHarness({
            fetchResponses: [errorResponse(403, 'quota exceeded for this key'), OK_STREAM()]
        });
        const { calls, state } = await harness.run();
        assert.equal(calls.fetches.length, 1);
        const history = state.chatHistory.value;
        assert.ok(history[history.length - 1].content.includes('当前供应商余额不足'));
    });
});

test('network-shaped fetch failures retry then succeed; programming errors do not retry', async () => {
    await withFastTimers(async () => {
        const network = createHarness({
            fetchResponses: [new TypeError('Failed to fetch'), OK_STREAM()]
        });
        const r1 = await network.run();
        assert.equal(r1.calls.fetches.length, 2, 'Failed to fetch is retryable');
        assert.equal(lastAssistant(r1.state).content, '好');

        const programming = createHarness({
            fetchResponses: [new TypeError('undefined is not a function'), OK_STREAM()]
        });
        const r2 = await programming.run();
        assert.equal(r2.calls.fetches.length, 1, 'non-network TypeError does not retry');
        const history = r2.state.chatHistory.value;
        assert.equal(history[history.length - 1].isError, true);
    });
});

test('exhausted network failures surface the friendly network message', async () => {
    await withFastTimers(async () => {
        const harness = createHarness({
            fetchResponses: [
                new TypeError('Failed to fetch'),
                new TypeError('Failed to fetch'),
                new TypeError('Failed to fetch')
            ]
        });
        const { calls, state } = await harness.run();
        assert.equal(calls.fetches.length, 3);
        const history = state.chatHistory.value;
        const errorBubble = history[history.length - 1];
        assert.equal(errorBubble.content, '网络请求失败：可能是 CORS 限制、网络不可用或服务端无响应', 'friendlyNetworkErrorMessage output reaches the bubble');
    });
});

// --- balance guard ----------------------------------------------------------

test('the account-balance guard runs once per user turn and blocking it prevents the fetch', async () => {
    await withFastTimers(async () => {
        const harness = createHarness({
            balanceAllows: false,
            fetchResponses: [OK_STREAM()]
        });
        const { calls, state } = await harness.run();
        assert.deepEqual(calls.balanceChecks, [['prov-1', '聊天供应商']]);
        assert.equal(calls.fetches.length, 0, 'a blocked balance reading stops the send');
        assert.equal(state.isGenerating.value, false);
    });
});

test('an empty chat provider API key fails fast with a configuration message', async () => {
    await withFastTimers(async () => {
        const harness = createHarness({
            apiKey: '',
            fetchResponses: [OK_STREAM()]
        });
        const { calls, state } = await harness.run();
        assert.equal(calls.fetches.length, 0, 'no request leaves the device without a key');
        const history = state.chatHistory.value;
        const errorBubble = history[history.length - 1];
        assert.ok(errorBubble.content.includes('未配置 API Key'), 'configuration guidance instead of a misleading network error');
    });
});

// --- tool continuation --------------------------------------------------------

test('tool continuation appends into the existing message and skips the balance guard', async () => {
    await withFastTimers(async () => {
        const toolCall = { id: 'tc-1', name: 'roll_dice', status: 'continuing' };
        const continuingMessage = {
            id: 'assistant-1', role: 'assistant', name: CHARACTER.name,
            content: '她握紧了剑。', reasoning: '', toolCalls: [toolCall]
        };
        const harness = createHarness({
            chatHistory: [
                assistantMsg(CHARACTER.first_mes, 'greet-1'),
                userMsg('掷个骰子', 'u-1'),
                continuingMessage
            ],
            fetchResponses: [sseResponse([sseFrame({ choices: [{ delta: { content: '骰子停在了六点。' } }] }), DONE_FRAME])]
        });
        const { calls, state } = await harness.run({
            continueAssistantMessageId: 'assistant-1',
            continuationToolCallId: 'tc-1',
            activeToolDepth: 1
        });

        assert.equal(calls.fetches.length, 1);
        assert.deepEqual(calls.balanceChecks, [], 'the user already paid for the turn in flight');

        // no new bubble: the reply is appended into the existing message
        assert.equal(state.chatHistory.value.length, 3);
        assert.equal(continuingMessage.content, '她握紧了剑。\n\n骰子停在了六点。');
        assert.equal(continuingMessage.shouldAnimate, false, 'the old bubble must not re-animate');
        assert.equal(continuingMessage.storageStatus, 'final');

        // usage accounting labels it as a continuation
        const continuationMeta = calls.recordApiUsage[0].meta;
        assert.deepEqual({ ...continuationMeta, durationMs: undefined }, { type: 'tool_continuation', model: 'test-model', providerId: 'prov-1', detail: '第 1 次续写', durationMs: undefined });
        assert.ok(Number.isFinite(continuationMeta.durationMs) && continuationMeta.durationMs >= 0);

        // the active-tool hook ran with the continued message and depth 1;
        // because it returns false the result context is reset
        assert.deepEqual(calls.handleActiveTool, [{ messageId: 'assistant-1', depth: 1 }]);
        assert.equal(toolCall.status, 'done', 'the continuing tool call is finalized');
        assert.equal(calls.resetActiveTool, 1);
        assert.equal(state.activeToolContinuationMessageId.value, null, 'continuation state cleared in finally');
        assert.equal(state.activeToolContinuationToolCallId.value, null);
    });
});

test('a continued tool run returning true suppresses post-generation turns', async () => {
    await withFastTimers(async () => {
        const toolCall = { id: 'tc-1', name: 'roll_dice', status: 'continuing' };
        const continuingMessage = {
            id: 'assistant-1', role: 'assistant', name: CHARACTER.name,
            content: '', reasoning: '', toolCalls: [toolCall]
        };
        const harness = createHarness({
            chatHistory: [assistantMsg(CHARACTER.first_mes, 'greet-1'), userMsg('掷个骰子', 'u-1'), continuingMessage],
            settings: { uiTemplateEnabled: true, uiTemplateMainModelAnalysis: false },
            memorySettings: { enabled: true },
            activeToolContinued: true,
            finalTurns: [{ indexes: [0, 1] }],
            fetchResponses: [sseResponse([sseFrame({ choices: [{ delta: { content: '续写内容' } }] }), DONE_FRAME])]
        });
        const { calls } = await harness.run({
            continueAssistantMessageId: 'assistant-1',
            continuationToolCallId: 'tc-1',
            activeToolDepth: 1
        });
        assert.deepEqual(calls.handleActiveTool, [{ messageId: 'assistant-1', depth: 1 }]);
        assert.deepEqual(calls.updateUiTemplates, [], 'no UI-template fallback while the tool chain continues');
        assert.equal(calls.extractMemory, 0, 'no memory extraction while the tool chain continues');
        assert.equal(calls.resetActiveTool, 0, 'result context stays for the next continuation hop');
    });
});

test('a failing continuation attaches the error to the continuing message instead of a new bubble', async () => {
    await withFastTimers(async () => {
        const toolCall = { id: 'tc-1', name: 'roll_dice', status: 'continuing' };
        const continuingMessage = {
            id: 'assistant-1', role: 'assistant', name: CHARACTER.name,
            content: '她握紧了剑。', reasoning: '', toolCalls: [toolCall]
        };
        const harness = createHarness({
            chatHistory: [assistantMsg(CHARACTER.first_mes, 'greet-1'), userMsg('掷个骰子', 'u-1'), continuingMessage],
            fetchResponses: [new TypeError('Failed to fetch'), new TypeError('Failed to fetch'), new TypeError('Failed to fetch')]
        });
        const { calls, state } = await harness.run({
            continueAssistantMessageId: 'assistant-1',
            continuationToolCallId: 'tc-1',
            activeToolDepth: 1
        });
        assert.equal(state.chatHistory.value.length, 3, 'no extra error bubble');
        assert.equal(continuingMessage.responseError, '网络请求失败：可能是 CORS 限制、网络不可用或服务端无响应');
        assert.deepEqual(calls.toasts, [{ message: '生成失败', type: 'error' }]);
    });
});

// --- abort / timeout ---------------------------------------------------------

test('a user abort mid-stream keeps the partial content with the interrupt label and stays silent', async () => {
    await withFastTimers(async () => {
        const frames = [
            sseFrame({ choices: [{ delta: { content: '我看见' } }] }),
            sseFrame({ choices: [{ delta: { content: '了雪原。' } }] })
        ];
        const harness = createHarness({
            fetchResponses: [
                (url, init) => ({
                    ok: true,
                    status: 200,
                    headers: { get: () => 'text/event-stream' },
                    text: async () => '',
                    body: {
                        getReader: () => {
                            let i = 0;
                            const signal = init.signal;
                            return {
                                read: () => {
                                    if (i < frames.length) {
                                        const value = frames[i++];
                                        return Promise.resolve({ done: false, value });
                                    }
                                    // Simulate the user tapping stop one macrotask
                                    // after the stream goes quiet.
                                    return new Promise((_, reject) => {
                                        const abortHandler = () => reject(signal.reason);
                                        if (signal.aborted) abortHandler();
                                        else signal.addEventListener('abort', abortHandler, { once: true });
                                        realSetTimeout(() => {
                                            harness.deps.abortController.value?.abort(new DOMException('生成已中止', 'AbortError'));
                                        }, 1);
                                    });
                                },
                                cancel: async () => { }
                            };
                        }
                    }
                })
            ]
        });
        const { calls, state } = await harness.run();

        const assistant = lastAssistant(state);
        assert.ok(assistant.content.startsWith('我看见了雪原。'), 'partial content is kept');
        assert.ok(assistant.content.includes('*-- 生成已中止 --*'), 'interrupt label appended');
        assert.equal(assistant.shouldAnimate, false);
        assert.deepEqual(calls.toasts, [], 'user aborts stay silent (no timeout toast)');
        assert.equal(state.isGenerating.value, false);
        assert.equal(calls.extractMemory, 0, 'cancelled turns do not extract memory');
    });
});

test('an abort during the tool continuation leaves no stale continuation flag behind when text is still unflushed', async () => {
    await withFastTimers(async () => {
        const toolCall = { id: 'tc-1', name: '关键词检索', status: 'continuing' };
        const continuingMessage = {
            id: 'assistant-1', role: 'assistant', name: CHARACTER.name,
            content: '她握紧了剑。', reasoning: '', toolCalls: [toolCall]
        };
        const frame = sseFrame({ choices: [{ delta: { content: '第1句。' } }] });
        const harness = createHarness({
            chatHistory: [assistantMsg(CHARACTER.first_mes, 'greet-1'), userMsg('掷个骰子', 'u-1'), continuingMessage],
            fetchResponses: [
                (url, init) => ({
                    ok: true,
                    status: 200,
                    headers: { get: () => 'text/event-stream' },
                    text: async () => '',
                    body: {
                        getReader: () => {
                            let i = 0;
                            const signal = init.signal;
                            return {
                                read: () => {
                                    // One chunk arrives and sits in the stream-append batch.
                                    if (i++ === 0) return Promise.resolve({ done: false, value: frame });
                                    // The user taps stop before the batch is flushed: stopGeneration
                                    // aborts the request and markActiveToolInlineWorkCancelled clears
                                    // the continuation state and marks the running step. The finally
                                    // block then flushes the batched text into the continuation.
                                    harness.deps.abortController.value?.abort(new DOMException('生成已中止', 'AbortError'));
                                    harness.state.activeToolContinuationMessageId.value = null;
                                    harness.state.activeToolContinuationToolCallId.value = null;
                                    harness.state.activeToolContinuationHasResponse.value = false;
                                    toolCall.status = 'error';
                                    return Promise.reject(signal.reason);
                                },
                                cancel: async () => { }
                            };
                        }
                    }
                })
            ]
        });
        const { calls, state } = await harness.run({
            continueAssistantMessageId: 'assistant-1',
            continuationToolCallId: 'tc-1',
            activeToolDepth: 1
        });

        const assistant = lastAssistant(state);
        assert.equal(assistant.id, 'assistant-1', 'the continuation stayed on its message');
        assert.ok(assistant.content.includes('第1句。'), 'the batched text was flushed into the message');
        assert.ok(assistant.content.includes('*-- 生成已中止 --*'), 'interrupt label appended');
        assert.equal(assistant.responseError, undefined, 'a user stop is not a failure of the continuation');
        assert.deepEqual(calls.toasts, [], 'user aborts stay silent');
        assert.equal(state.activeToolContinuationMessageId.value, null);
        assert.equal(state.activeToolContinuationToolCallId.value, null);
        assert.equal(state.activeToolContinuationHasResponse.value, false, 'no stale continuation flag is left behind');
    });
});

test('a first-byte timeout produces the timeout toast and the timeout error bubble', async () => {
    await withFastTimers(async () => {
        const harness = createHarness({
            fetchResponses: [new Promise(() => { })]
        });
        const { calls, state } = await harness.run();

        const history = state.chatHistory.value;
        const errorBubble = history[history.length - 1];
        assert.equal(errorBubble.isError, true);
        assert.ok(errorBubble.content.includes('*-- 生成超时 --*'));
        assert.deepEqual(calls.toasts, [{ message: '生成超时', type: 'error' }]);
        assert.equal(state.isGenerating.value, false);
    });
});

// --- post-generation hooks (finally block) -----------------------------------

const waitTick = () => new Promise((resolve) => realSetTimeout(resolve, 10));

test('memory extraction runs after a completed turn when enabled', async () => {
    await withFastTimers(async () => {
        const harness = createHarness({
            memorySettings: { enabled: true },
            finalTurns: [{ indexes: [0, 1] }],
            fetchResponses: [OK_STREAM()]
        });
        const { calls } = await harness.run();
        await waitTick();
        assert.equal(calls.extractMemory, 1, 'extractMemoryFromChat scheduled after the turn');
    });
});

test('disabled memory skips extraction even on completed turns', async () => {
    await withFastTimers(async () => {
        const harness = createHarness({
            finalTurns: [{ indexes: [0, 1] }],
            fetchResponses: [OK_STREAM()]
        });
        const { calls } = await harness.run();
        await waitTick();
        assert.equal(calls.extractMemory, 0);
    });
});

test('UI template fallback mode updates templates for the generated message', async () => {
    await withFastTimers(async () => {
        const harness = createHarness({
            settings: { uiTemplateEnabled: true, uiTemplateMainModelAnalysis: false },
            finalTurns: [{ indexes: [0, 1] }],
            fetchResponses: [OK_STREAM()]
        });
        const { calls, state } = await harness.run();
        await waitTick();
        assert.deepEqual(calls.applyMainModel, [], 'fallback mode never calls the main-model analyzer');
        assert.equal(calls.updateUiTemplates.length, 1);
        assert.deepEqual(calls.updateUiTemplates[0], { manual: false, targetMessageId: lastAssistant(state).id });
    });
});

test('UI template main-model analysis runs inline and falls back on needsFallback', async () => {
    await withFastTimers(async () => {
        const analyzing = createHarness({
            settings: { uiTemplateEnabled: true, uiTemplateMainModelAnalysis: true },
            fetchResponses: [OK_STREAM()]
        });
        const r1 = await analyzing.run();
        await waitTick();
        const assistant = lastAssistant(r1.state);
        assert.deepEqual(r1.calls.applyMainModel, [{ messageId: assistant.id, model: 'test-model' }]);
        assert.deepEqual(r1.calls.updateUiTemplates, [], 'a clean analysis does not fall back');

        const fallback = createHarness({
            settings: { uiTemplateEnabled: true, uiTemplateMainModelAnalysis: true },
            applyMainModelResult: { needsFallback: true },
            fetchResponses: [OK_STREAM()]
        });
        const r2 = await fallback.run();
        await waitTick();
        assert.deepEqual(r2.calls.updateUiTemplates, [{ manual: true, targetMessageId: lastAssistant(r2.state).id }]);
    });
});

test('TTS auto play speaks the generated reply when enabled', async () => {
    await withFastTimers(async () => {
        const harness = createHarness({
            settings: { ttsEnabled: true, ttsAutoPlay: true },
            fetchResponses: [OK_STREAM()]
        });
        const { calls, state } = await harness.run();
        await waitTick();
        const targetIndex = state.chatHistory.value.findIndex((m) => m.id === lastAssistant(state).id);
        assert.deepEqual(calls.speak, [targetIndex]);
        assert.deepEqual(calls.toasts, []);
    });
});

test('the style filter rewrites the finalized body and records hits when enabled', async () => {
    await withFastTimers(async () => {
        const enabled = createHarness({
            settings: { styleFilterEnabled: true },
            fetchResponses: [sseResponse([
                sseFrame({ choices: [{ delta: { content: '他极其愤怒。' } }] }),
                DONE_FRAME
            ])]
        });
        const r1 = await enabled.run();
        const m1 = lastAssistant(r1.state);
        assert.ok(!m1.content.includes('极其'), 'blocked-style word removed from the body');
        assert.ok(Array.isArray(m1.styleFilterHits), 'hits recorded on the message');

        const disabled = createHarness({
            fetchResponses: [sseResponse([
                sseFrame({ choices: [{ delta: { content: '他极其愤怒。' } }] }),
                DONE_FRAME
            ])]
        });
        const r2 = await disabled.run();
        assert.ok(lastAssistant(r2.state).content.includes('极其'), 'filter off means the body is untouched');
    });
});

// --- diagnostics accounting ---------------------------------------------------

test('diagnostics accounting records the full stage chain without plaintext', async () => {
    await withFastTimers(async () => {
        RPHRequestDiagnostics.clear();
        const harness = createHarness({
            fetchResponses: [sseResponse([
                sseFrame({ choices: [{ delta: { reasoning_content: '想一想' } }] }),
                sseFrame({ choices: [{ delta: { content: '好' } }] }),
                sseFrame({ choices: [{ delta: {} }], usage: { prompt_tokens: 3, completion_tokens: 2 } }),
                DONE_FRAME
            ])]
        });
        await harness.run();
        await waitTick();

        const record = RPHRequestDiagnostics.getLatest();
        assert.ok(record, 'a chat record was journaled');
        assert.equal(record.category, 'chat');
        assert.equal(record.action, 'generate');
        assert.equal(record.requestType, 'chat');
        assert.equal(record.result, 'ok');
        assert.deepEqual(record.scope, { characterId: 'char-1', chatScopeId: 'chat-scope-1' }, 'ids only, no free text in scope');

        // privacy invariants: lengths only, never body text
        assert.equal(record.inputs.length, 1);
        assert.equal(record.inputs[0].kind, 'chat_request');
        assert.ok(record.inputs[0].chars > 0);
        assert.equal('content' in record.inputs[0], false, 'no message text in inputs');
        assert.equal('content' in record.outputs, false, 'no reply text in outputs');
        assert.ok(record.outputs.finalContentChars === String('好').length);
        assert.ok(record.outputs.finalReasoningChars === String('想一想').length);

        // full stage chain in order
        const stageNames = record.stages.map((s) => s.stage);
        const expectedSubsequence = ['started', 'waiting_headers', 'waiting_first_token', 'streaming', 'completed'];
        let cursor = 0;
        for (const expected of expectedSubsequence) {
            const found = stageNames.indexOf(expected, cursor);
            assert.ok(found >= 0, `stage ${expected} present in order`);
            cursor = found + 1;
        }

        // attempt behavior carries sampling metadata
        const attempt = record.behaviors.find((b) => b.name === 'prepare_chat_attempt');
        assert.ok(attempt, 'prepare_chat_attempt journaled');
        assert.deepEqual(attempt.meta, { attempt: 1, maxAttempts: 3, temperature: 0.8, maxTokens: 1024 });

        // usage lands on the compat response projection
        assert.deepEqual(record.response?.usage, { prompt_tokens: 3, completion_tokens: 2 });
        assert.ok(String(record.endpoint || '').includes('api.test'), 'endpoint label keeps origin and path only');
    });
});

test('lexical memory recall is journaled as a behavior with counts only', async () => {
    await withFastTimers(async () => {
        RPHRequestDiagnostics.clear();
        const harness = createHarness({
            memorySettings: { enabled: true },
            fetchResponses: [OK_STREAM()]
        });
        harness.deps.getLastMemoryRecallStats = () => ({ count: 2, chars: 120 });
        await harness.run();
        await waitTick();

        const record = RPHRequestDiagnostics.getLatest();
        const recall = record.behaviors.find((b) => b.name === 'memory_recall');
        assert.ok(recall, 'memory_recall behavior journaled');
        assert.equal(recall.result, 'ok');
        assert.equal(recall.chars, 120);
        assert.deepEqual(recall.meta, { recalled: 2, mode: 'lexical' });
    });
});

test('tool continuations are journaled as tool_continuation requests', async () => {
    await withFastTimers(async () => {
        RPHRequestDiagnostics.clear();
        const toolCall = { id: 'tc-1', name: 'roll_dice', status: 'continuing' };
        const continuingMessage = {
            id: 'assistant-1', role: 'assistant', name: CHARACTER.name,
            content: '', reasoning: '', toolCalls: [toolCall]
        };
        const harness = createHarness({
            chatHistory: [assistantMsg(CHARACTER.first_mes, 'greet-1'), userMsg('掷个骰子', 'u-1'), continuingMessage],
            fetchResponses: [OK_STREAM()]
        });
        await harness.run({
            continueAssistantMessageId: 'assistant-1',
            continuationToolCallId: 'tc-1',
            activeToolDepth: 1
        });
        await waitTick();
        const record = RPHRequestDiagnostics.getLatest();
        assert.equal(record.category, 'chat');
        assert.equal(record.action, 'tool_continuation');
        assert.equal(record.requestType, 'tool_continuation');
        assert.equal(record.result, 'ok');
    });
});

// --- Capacity gate (plan 上下文容量与软阈值方案 v2 §4.2) ---------------------

test('pressure: yieldable world-info entries leave the re-assembled request', async () => {
    await withFastTimers(async () => {
        // Capacity 20000 / O 64: soft line 16000, hard cap 19536 — the entry
        // pushes used past the soft line while staying under the hard cap,
        // so the gate yields it and the request flies without it.
        const bigEntry = 'x'.repeat(66000);
        const harness = createHarness({
            capacityTokens: 20000,
            maxOutputTokens: 64,
            chatHistory: [
                assistantMsg(CHARACTER.first_mes, 'greet-1'),
                userMsg('魔剑在哪里？', 'u-1')
            ],
            worldInfo: [
                // The big entry is the lowest-priority triggered one; the small
                // high-order entry is the forced survivor (保底一条).
                { keys: ['魔剑'], content: bigEntry, position: 'at_depth', depth: 2, order: 0, enabled: true, comment: '巨条目' },
                { keys: ['魔剑'], content: '剑柄刻着旧王朝的纹章。', position: 'at_depth', depth: 2, order: 9, enabled: true, comment: '保底条目' }
            ],
            fetchResponses: [OK_STREAM()]
        });
        const { calls } = await harness.run();
        const payload = requestPayload(calls);
        assert.ok(!JSON.stringify(payload.messages).includes(bigEntry.slice(0, 100)),
            'the yieldable entry was planned away before the request flew');
        assert.ok(calls.fetches.length >= 1, 'the request still flew (fail-open send)');
    });
});

test('hard boundary: an oversized current input refuses to send with a readable error', async () => {
    await withFastTimers(async () => {
        const harness = createHarness({
            capacityTokens: 150,
            chatHistory: [assistantMsg(CHARACTER.first_mes, 'greet-1'), userMsg('u'.repeat(2000), 'u-1')],
            fetchResponses: [OK_STREAM()]
        });
        const { calls, state } = await harness.run();
        assert.equal(calls.fetches.length, 0, 'nothing is sent past the hard boundary');
        const history = state.chatHistory.value;
        const errorBubble = history[history.length - 1];
        assert.ok(errorBubble.content.includes('上下文容量不足'), `readable refusal, got: ${errorBubble.content.slice(0, 80)}`);
        assert.ok(errorBubble.content.includes('模型池'), 'the error points at the capacity knob');
    });
});
