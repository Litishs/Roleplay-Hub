import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const [app, sender, chatGuardSource, capConfig, java, uiState, utils, uiTemplatePipeline, dataLoaderSource, requestDiagnostics, toolPipeline, apiError, diagnosticsExport, providerConfig, modelSelection] = await Promise.all([
    readFile(new URL('../src/modules/app.mjs', import.meta.url), 'utf8'),
    readFile(new URL('../src/composables/useMessageSender.mjs', import.meta.url), 'utf8'),
    readFile(new URL('../src/modules/chat-request-guard.mjs', import.meta.url), 'utf8'),
    readFile(new URL('../capacitor.config.json', import.meta.url), 'utf8'),
    readFile(new URL('../android/app/src/main/java/com/roleplayhub/app/NativeStoragePlugin.java', import.meta.url), 'utf8'),
    readFile(new URL('../src/composables/useUiState.mjs', import.meta.url), 'utf8'),
    readFile(new URL('../src/modules/utils.mjs', import.meta.url), 'utf8'),
    readFile(new URL('../src/composables/useUiTemplatePipeline.mjs', import.meta.url), 'utf8'),
    readFile(new URL('../src/composables/useDataLoader.mjs', import.meta.url), 'utf8'),
    readFile(new URL('../src/modules/request-diagnostics.mjs', import.meta.url), 'utf8'),
    readFile(new URL('../src/composables/useActiveToolPipeline.mjs', import.meta.url), 'utf8'),
    readFile(new URL('../src/modules/api-error.mjs', import.meta.url), 'utf8'),
    readFile(new URL('../src/composables/useDiagnosticsExport.mjs', import.meta.url), 'utf8'),
    // The provider glue moved here in arch slimming C5.
    readFile(new URL('../src/composables/useProviderConfig.mjs', import.meta.url), 'utf8'),
    // The model fetch glue moved here in arch slimming C6.
    readFile(new URL('../src/composables/useModelSelection.mjs', import.meta.url), 'utf8')
]);
    const _appJs = readFileSync(new URL("../src/modules/app.mjs", import.meta.url), "utf8");
const [aboutPanelHtml, usagePanelHtml, settingsPanelHtml, _worldInfoHtml] = await Promise.all([
        // The settings-footer UpdateChecker retired (2026-12-02); the version
        // display now lives on the About page hero.
        readFile(new URL("../src/components/views/AboutPanel.vue", import.meta.url), "utf8"),
        readFile(new URL("../src/components/views/UsageStatsPanel.vue", import.meta.url), "utf8"),
        readFile(new URL("../src/components/views/SettingsPanel.vue", import.meta.url), "utf8"),
        readFile(new URL("../src/components/views/WorldInfoPanel.vue", import.meta.url), "utf8")
    ]);


test('API URL normalization is unified and handles trailing slashes', () => {
    assert.ok(providerConfig.includes('const getApiEndpoint = (path) => {'));
    assert.ok(providerConfig.includes("replace(/\\/+$/, '')"));
    assert.ok(providerConfig.includes("replace(/^\\/+/, '')"));
});

// 2026-08-29 (Phase 2.2): the chat generation pipeline moved from app.mjs to
// src/composables/useMessageSender.mjs; assertions for pipeline-internal text
// read from `sender` instead of `app`.
test('聊天请求按首包、首有效 token、有效流空闲和总时长超时', () => {
    // 2026-09-22: 超时阈值改为可在 设置 → API 连接与服务 → 聊天参数 中配置；
    // 发送管线经 resolveRequestTimeouts(settings) 解析（缺失/非法回退默认，clamp [10,1800] 秒）。
    assert.ok(sender.includes('const chatTimeouts = resolveRequestTimeouts(settings);'), 'timeouts resolved from settings');
    assert.ok(sender.includes('firstByteMs: chatTimeouts.firstByteMs,'));
    assert.ok(sender.includes('firstTokenMs: chatTimeouts.firstTokenMs,'));
    assert.ok(sender.includes('streamIdleMs: chatTimeouts.streamIdleMs,'));
    assert.ok(sender.includes('totalMs: chatTimeouts.totalMs'));
    // 2026-09-25: 聊天参数 folds like 生图设置 and both sections sit in a visible
    // subsection card so the accordion affordance is obvious. 2026-12-01: both
    // cards moved into the standalone ApiConfigPage (高级 group, collapsed by
    // default there — the page leads with the connection wizard).
    const apiConfigHtml = readFileSync(new URL('../src/components/views/ApiConfigPage.vue', import.meta.url), 'utf8');
    assert.ok(apiConfigHtml.includes('chatParamsOpen = !chatParamsOpen'), '聊天参数 accordion toggle exists');
    assert.ok(apiConfigHtml.includes('const chatParamsOpen = ref(false)'), '聊天参数 defaults collapsed under 高级');
    assert.ok((apiConfigHtml.match(/settings-subsection-card/g) || []).length >= 2, 'both 聊天参数 and 生图设置 use the subsection card');
    const stylesCss = readFileSync(new URL('../assets/css/styles.css', import.meta.url), 'utf8');
    assert.ok(stylesCss.includes('.settings-subsection-card {'), 'subsection card base style exists');
    assert.ok(stylesCss.includes("[data-theme='dark'] .settings-accordion .settings-subsection-card"), 'subsection card has a dark theme override');
    // 2026-09-25: the four timeout inputs live in the API 连接与服务 → 聊天参数 card
    // (moved out of AdvancedSettings so timeout tuning sits next to the request
    // params it governs; issue #4's reporter could not find the entry point).
    assert.ok(apiConfigHtml.includes('requestFirstByteTimeout'), 'timeout inputs live in ApiConfigPage chat params card');
    assert.ok(apiConfigHtml.includes('@change="normalizeRequestTimeout(item.key)"'), 'timeout inputs clamp on change');
    // 2026-09-26: range sliders, not number spinners — the tiny up/down steppers
    // are hard to tap on phones (review feedback on the first deployable cut).
    assert.ok(apiConfigHtml.includes('v-model.number="settings[item.key]" type="range"'), 'timeout knobs are mobile-friendly range sliders');
    const advancedSettingsHtml = readFileSync(new URL('../src/components/settings/AdvancedSettings.vue', import.meta.url), 'utf8');
    assert.ok(!advancedSettingsHtml.includes('requestFirstByteTimeout'), 'AdvancedSettings no longer hosts the timeout inputs');
    // watchdog 必须提升到函数作用域声明(finally 才能清理), 不能只在 try 块内 const 声明
    assert.ok(sender.includes('let chatWatchdog = null;'));
    assert.ok(sender.includes('chatWatchdog = setInterval'));
    assert.ok(!sender.includes('const chatWatchdog = setInterval'));
    // 2026-08-28: the guard's create() must be invoked directly. The old alias
    // (`const chatRequestGuard = createChatRequestGuard`) crashed every send with
    // "chatRequestGuard.create is not a function", misreported as a CORS error.
    assert.ok(!sender.includes('const chatRequestGuard = createChatRequestGuard;'));
    assert.ok(sender.includes('const chatGuard = createChatRequestGuard({'));
    assert.ok(sender.includes('const markMeaningfulChatActivity = (content, reasoning) => {'));
    assert.ok(!sender.includes('lastChatActivityMs = Date.now();'));
    assert.ok(sender.includes('clearInterval(chatWatchdog);'));
    assert.ok(sender.includes('chatWatchdog = null;'));
    // Android WebView 偶尔不会在 abort 后及时结束 fetch/reader Promise，必须主动 race 超时。
    // (arch slimming C1: raceWithTimeout moved to src/modules/api-error.mjs)
    assert.ok(apiError.includes('export const raceWithTimeout = async (operation, timeoutMs, onTimeout'));
    assert.ok(sender.includes('response = await raceWithTimeout('));
    // 2026-11-28 (audit #7): the stream/text reading moved to the reader stage
    const readerSource = readFileSync(new URL('../src/composables/send-pipeline/chat-response-reader.mjs', import.meta.url), 'utf8');
    assert.ok(readerSource.includes('reader.read(),'));
    assert.ok(readerSource.includes('response.text(),'));
    assert.ok(readerSource.includes("if (trimmedLine.startsWith('data:'))"));
    assert.ok(sender.includes('throw generationController.signal.reason || error;'));
    assert.ok(sender.includes("throw new Error('模型结束了流式响应，但没有返回正文或思维内容')"));
    assert.ok(chatGuardSource.includes("stage: 'timed_out_waiting_first_token'"));
    assert.ok(chatGuardSource.includes("stage: 'timed_out_streaming'"));
    const senderJs = readFileSync(new URL('../src/composables/useMessageSender.mjs', import.meta.url), 'utf8');
    assert.ok(senderJs.includes('../modules/chat-request-guard.mjs'));
});

test('聊天参数与生图设置卡片提供恢复默认（密钥不参与重置）', () => {
    const settingsStateSource = readFileSync(new URL('../src/composables/useSettingsState.mjs', import.meta.url), 'utf8');
    const apiConfigHtml = readFileSync(new URL('../src/components/views/ApiConfigPage.vue', import.meta.url), 'utf8');
    // 默认值单一来源：两张卡的「恢复默认」与 settings 初始值共用同一份冻结常量。
    assert.ok(settingsStateSource.includes('export const CHAT_PARAMS_CARD_DEFAULTS'), 'chat card defaults exported');
    assert.ok(settingsStateSource.includes('export const IMAGE_GEN_CARD_DEFAULTS'), 'image card defaults exported');
    assert.ok(settingsStateSource.includes('temperature: CHAT_PARAMS_CARD_DEFAULTS.temperature'), 'reactive seeds from the exported defaults');
    assert.ok(settingsStateSource.includes('imageModel: IMAGE_GEN_CARD_DEFAULTS.imageModel'), 'reactive seeds from the exported defaults');
    // imageGenKey 是凭据而非偏好：恢复默认不能清掉用户的生图密钥。
    const imageGenDefaultsStart = settingsStateSource.indexOf('export const IMAGE_GEN_CARD_DEFAULTS');
    const imageGenDefaultsBlock = settingsStateSource.slice(imageGenDefaultsStart, settingsStateSource.indexOf('});', imageGenDefaultsStart));
    assert.ok(!imageGenDefaultsBlock.includes('imageGenKey'), 'imageGenKey is deliberately not reset by 恢复默认');
    // 两张卡的头部都暴露恢复入口，走 ctx 上的 showToast 反馈。
    assert.ok(apiConfigHtml.includes('restoreChatParamsDefaults'), 'chat params card has a restore button');
    assert.ok(apiConfigHtml.includes('restoreImageGenDefaults'), 'image gen card has a restore button');
    assert.ok(apiConfigHtml.includes('Object.assign(ctx.settings, CHAT_PARAMS_CARD_DEFAULTS)'), 'restore assigns the shared defaults');
    assert.ok(apiConfigHtml.includes('Object.assign(ctx.settings, IMAGE_GEN_CARD_DEFAULTS)'), 'restore assigns the shared defaults');
});

test('记忆召回走账本词法路径，发送链路不再调用嵌入接口', () => {
    assert.ok(sender.includes('getLastMemoryRecallStats'));
    assert.ok(sender.includes("name: 'memory_recall'"));
    assert.ok(!sender.includes('requestMemoryEmbeddings'));
    assert.ok(!sender.includes('selectVectorMemoriesForChatContext'));
    assert.ok(!app.includes('const memoryRecallFallback = recallFallbackSelect;'));
    assert.ok(app.includes("import { VIEW_DEFAULTS, buildMemoryRecall, buildMemoryView } from './memory-view.mjs';"));
    assert.ok(app.includes('const selectMemoryLedgerRecall = () => {'));
});

test('SSE 网络心跳不会刷新有效 token 活跃时间', () => {
    // 2026-11-28 (audit #7): the SSE loop lives in the reader stage module
    const readerModuleSource = readFileSync(new URL('../src/composables/send-pipeline/chat-response-reader.mjs', import.meta.url), 'utf8');
    const streamStart = readerModuleSource.indexOf('while (true) {', readerModuleSource.indexOf('const reader = response.body.getReader();'));
    const streamEnd = readerModuleSource.indexOf('flushNativeReasoning();', streamStart);
    const streamLoop = readerModuleSource.slice(streamStart, streamEnd);
    assert.ok(streamLoop.includes('requestDiagnostic?.networkChunk(value?.byteLength || 0);'));
    assert.ok(streamLoop.includes('markMeaningfulChatActivity(rawContent, reasoning);'));
    assert.ok(!streamLoop.includes('lastMeaningfulChatActivityMs = Date.now();'));
});

test('聊天保存卡顿不会占住生成状态和读秒计时器', () => {
    const generateStart = sender.indexOf('const generateResponseCore = async');
    const finallyStart = sender.indexOf('            } finally {', generateStart);
    const finallyEnd = sender.indexOf('                const needsPostGenerationTurns', finallyStart);
    const finalizer = sender.slice(finallyStart, finallyEnd);

    assert.ok(finalizer.includes("saveChatHistoryNow().catch(error => console.error('Final chat save failed:', error));"));
    assert.ok(!finalizer.includes('await saveChatHistoryNow();'));
    assert.ok(finalizer.indexOf('clearInterval(waitTimer);') < finalizer.indexOf('isGenerating.value = false;'));
    assert.ok(sender.includes('const generateResponse = async (startTime = null, options = {}) => {'));
    assert.ok(sender.includes("console.error('Unhandled generation failure:', error);"));
    assert.ok(sender.includes('if (!isGenerating.value) return;'));
});

test('chat errors render as character replies and are excluded from model context', () => {
    assert.ok(app.includes('const createCharacterErrorReply ='));
    assert.ok(app.includes('isError: true'));
    assert.ok(app.includes('if (message.isError) return;'));
    assert.ok(sender.includes('chatHistory.value.push(createCharacterErrorReply(interruptLabel));'));
    assert.ok(sender.includes('chatHistory.value.push(createCharacterErrorReply(errorMessage));'));
    // 2026-08-05 真机回归: url 必须提升到函数作用域，catch 里 friendlyNetworkErrorMessage 才能拿到端点
    // 2026-08-08: 聊天供应商解耦后，端点取自聊天供应商而非设置页浏览的供应商
    assert.ok(sender.includes("const chatUrl = getChatProviderEndpoint('chat/completions');"));
    assert.ok(sender.includes('friendlyNetworkErrorMessage(error, chatUrl)'));
    assert.ok(!sender.includes('friendlyNetworkErrorMessage(error, url)'));
    const messageList = readFileSync(new URL('../src/components/chat/MessageList.vue', import.meta.url), 'utf8');
    assert.ok(messageList.includes("msg.isError ? 'bg-red-50/80 text-red-800 border border-red-300/50'"));
});

test('offline chat flow no longer pops toasts (UI template analysis + auto model fetch)', () => {
    // 变量分析失败只保留内联状态条，不再弹 toast
    // 2026-08-29 (Phase 3.0): the UI template analysis pipeline moved from
    // app.mjs to src/composables/useUiTemplatePipeline.mjs; assertions for
    // pipeline-internal text read from `uiTemplatePipeline` instead of `app`.
    assert.ok(uiTemplatePipeline.includes("const failUiTemplateAnalysis = (message, targetMessageId = null) => {"));
    assert.ok(uiTemplatePipeline.includes("markUiTemplateStatus('error', message, 0, targetMessageId);"));
    assert.ok(!uiTemplatePipeline.includes("showToast(message, 'error');"));
    // 自动拉取模型失败保持静默，只有手动拉取才弹 toast
    assert.ok(modelSelection.includes("if (isManual) showToast('\u83b7\u53d6\u6a21\u578b\u5931\u8d25: ' + error.message, 'error');"));
    // 变量分析失败提示以内联红条展示在设置页
    const uiHtml = readFileSync(new URL('../src/components/views/UiTemplatePanel.vue', import.meta.url), 'utf8');
    assert.ok(uiHtml.includes("uiTemplateUpdateStatus.state === 'error'"));
});

test('release baseline stays clean; debug builds use the 10000+ -debug.N scheme', () => {
    // 2026-09-06: build scripts no longer auto-bump android/version.properties.
    // The old "+1 per build" rule inflated the tracked file to 2.69 (code 169)
    // while the actual shipped release was v2.60.  The file is now a
    // hand-maintained release baseline (bumped only by release commits); CI
    // derives the real version from the git tag and rewrites it.
    // 2026-11-10: releases switched to SemVer three-segment tags.  CI derives
    // versionCode = (X-1)*100000 + Y*1000 + Z, so release baselines live at
    // >= 100000 (2.70.0 = 170000) — above the legacy X.Y line (< 1000) and the
    // debug 10000+ segment, and monotonic against every installed build.
    const versionProps = readFileSync(new URL('../android/version.properties', import.meta.url), 'utf8');
    const codeMatch = versionProps.match(/^versionCode=(\d+)$/m);
    const nameMatch = versionProps.match(/^versionName=(\d+\.\d+(\.\d+)?)$/m);
    assert.ok(codeMatch && Number(codeMatch[1]) >= 100000, 'release baseline versionCode must stay above the legacy line and the 10000+ debug segment');
    assert.ok(nameMatch, 'versionName must look like X.Y or X.Y.Z (no -debug suffix in the baseline)');

    const buildGradle = readFileSync(new URL('../android/app/build.gradle', import.meta.url), 'utf8');
    assert.ok(buildGradle.includes("file('../version.properties')"));
    assert.ok(buildGradle.includes("project.findProperty('rphVersionCode')"));
    assert.ok(buildGradle.includes("project.findProperty('rphVersionName')"));
    assert.ok(buildGradle.includes('versionCode appVersionCode'));
    assert.ok(buildGradle.includes('versionName appVersionName'));

    // Debug builds: baseline + untracked counter in debug_apk/ (10000+ range),
    // passed to gradle via -P overrides; version.properties is never written.
    // 2026-09-24: versionCode keeps the global monotonic counter (so a new
    // debug APK always installs over an older one); the -debug.N sequence in
    // versionName is per-baseline and restarts at 1 on a new baseline.
    const script = readFileSync(new URL('../scripts/build-android-debug.ps1', import.meta.url), 'utf8');
    assert.ok(script.includes('$nextVersionCode = [int]$state.versionCode + 1'), 'debug versionCode continues the global monotonic counter');
    assert.ok(script.includes('$nextSeq = if ($state.baseline -eq $baselineVersionName) { [int]$state.seq + 1 } else { 1 }'), 'debug name sequence restarts at 1 on a new baseline');
    assert.ok(script.includes("$nextVersionName = '{0}-debug.{1}' -f $baselineVersionName"));
    assert.ok(script.includes('"-PrphVersionCode=$nextVersionCode"'));
    assert.ok(script.includes('"-PrphVersionName=$nextVersionName"'));
    assert.ok(script.includes('Roleplay-Hub-$nextVersionName.apk'));
    assert.ok(!script.includes('Set-Content -LiteralPath $versionFile'), 'debug builds must not rewrite version.properties');

    // Release builds: read-only too; the canonical version comes from the tag in CI.
    const releaseScript = readFileSync(new URL('../scripts/build-android-release.ps1', import.meta.url), 'utf8');
    assert.ok(!releaseScript.includes('Set-Content -LiteralPath $versionFile'), 'release builds must not rewrite version.properties');
    assert.ok(releaseScript.includes('Roleplay-Hub-$releaseVersionName-release.apk'));

    // 关于页（英雄区与更新卡）展示版本号
    assert.ok(aboutPanelHtml.includes('v{{ appVersionName }}'));
    // Version display state lives in useUiState (Phase 2); app.mjs keeps the getInfo wiring
    assert.ok(uiState.includes('const appVersionName = ref'));
    assert.ok(app.includes('const uiState = useUiState();'));
    assert.ok(app.includes('await nativeApp.getInfo?.();'));
});

test('chat request retries transient failures (429/5xx/network) with backoff', () => {
    assert.ok(sender.includes('CHAT_MAX_ATTEMPTS = 3'));
    assert.ok(sender.includes('const sleepChatRetry = (attempt) =>'));
    assert.ok(sender.includes('for (let chatAttempt = 1; chatAttempt <= CHAT_MAX_ATTEMPTS; chatAttempt++)'));
    assert.ok(sender.includes('isRetryableChatHttpStatus(status) && chatAttempt < CHAT_MAX_ATTEMPTS'));
    assert.ok(sender.includes('isRetryableChatNetworkError(error) && chatAttempt < CHAT_MAX_ATTEMPTS'));
    assert.ok(sender.includes('isUserAbortError(error)'));
});

test('chat errors get friendly network hints and are truncated', () => {
    // (arch slimming C1: friendlyNetworkErrorMessage moved to src/modules/api-error.mjs)
    assert.ok(apiError.includes("export const friendlyNetworkErrorMessage = (error, _url = '') => {"));
    // 2026-09-06: Android now permits cleartext HTTP via
    // network_security_config.xml, so friendlyNetworkErrorMessage must NOT
    // flag http:// endpoints anymore (the old hint misblocked LAN model
    // servers).  Assert the stale guard stays deleted.
    assert.ok(!app.includes('\u68c0\u6d4b\u5230\u660e\u6587 HTTP'));   // stale cleartext-HTTP hint (removed)
    assert.ok(apiError.includes('CORS \u9650\u5236'));                        // CORS ??
    assert.ok(sender.includes('\u8bf7\u6c42\u8fc7\u4e8e\u9891\u7e41\uff08429\uff09')); // ???????429?
    assert.ok(sender.includes('const truncateErrorMessage = (message, maxLength = 600) => {'));
    assert.ok(sender.includes('truncateErrorMessage(friendlyNetworkErrorMessage(error, chatUrl))'));
    // 2026-08-28: the chat provider is pinned once per generation so URL,
    // Authorization header and diagnostics never drift from each other
    assert.ok(sender.includes('const chatProviderForRequest = getChatProvider();'));
    assert.ok(sender.includes("'Authorization': `Bearer ${chatProviderForRequest.apiKey}`"));
    // empty chat-provider key must surface a clear message instead of the
    // misleading "network request failed" TypeError branch
    assert.ok(sender.includes('未配置 API Key')); // ????? API Key
    // 2026-08-28: network errors are matched by message shape, not by TypeError
    // name — non-network TypeErrors (programming bugs) must surface verbatim
    assert.ok(!sender.includes("if (error?.name === 'TypeError') return true;"));
    assert.ok(!sender.includes("if (error?.name === 'TypeError' || /failed to fetch/i.test(message))"));
    assert.ok(sender.includes('/failed to fetch|network error|networkerror|networkrequestfailed|load failed/i'));
});

test('the model-list fetch has a 15s timeout', () => {
    assert.ok(modelSelection.includes('AbortSignal.timeout(15000)'));
});

test('the chat model is the settings pair; an empty one is caught before a request is sent', () => {
    // 2026-12-26: the slots are gone, so there is no preset chain to fall
    // back through — the chat model is the (provider, model) pair itself.
    assert.ok(modelSelection.includes("const resolveChatModel = () => String(settings.model || '').trim();"));
    assert.ok(modelSelection.includes('const syncChatModelFromPresets = () => resolveChatModel();'));
    // Phase 3.0: the loadData call site moved to useDataLoader.mjs
    assert.ok(dataLoaderSource.includes('syncChatModelFromPresets();'));
    assert.ok(sender.includes('const requestModel = syncChatModelFromPresets();'));
    assert.ok(sender.includes("showToast('请先在设置中选择聊天模型', 'error');"));
});

test('release debug flag is disabled in capacitor config', () => {
    const config = JSON.parse(capConfig);
    assert.equal(config.android.webContentsDebuggingEnabled, false);
});

test('NativeStoragePlugin still exposes clipboardRead for the paste fix', () => {
    assert.ok(java.includes('public void clipboardRead(PluginCall call)'));
});

test('memory summary requests keep the shared 60s timeout wrapper', () => {
    assert.ok(app.includes('MEMORY_API_TIMEOUT_MS = 60000'));
    assert.ok(app.includes('const withTimeoutSignal = (signal, ms = MEMORY_API_TIMEOUT_MS) => {'));
    assert.ok(app.includes('signal: withTimeoutSignal(signal)'));
    assert.ok(!app.includes('validateEmbeddingVectors'), 'no embedding vector validation remains');
});

test('UI template analysis is concurrency-throttled', () => {
    // Phase 3.0: pipeline moved to useUiTemplatePipeline.mjs
    assert.ok(uiTemplatePipeline.includes('UI_TEMPLATE_ANALYSIS_CONCURRENCY = 3'));
    // Phase 2.3: runWithConcurrency moved to utils.mjs; call site stays in the pipeline
    assert.ok(utils.includes('export const runWithConcurrency = async (items, limit, worker) => {'));
    assert.ok(uiTemplatePipeline.includes('await runWithConcurrency(templates, UI_TEMPLATE_ANALYSIS_CONCURRENCY, async (template) => {'));
});

test('request diagnostics export copies JSON to clipboard', () => {
    // v1 upgrade: export accepts optional `mode` ('copy' default / 'file'),
    // exposes a buildDiagnosticsExportEnvelope helper, and writes both copy
    // and file-download diagnostics export.  Plan B further exposes a chat-
    // only counter so the original "LLM request count" semantics survives
    // alongside the new "all activities" tally.
    // (arch slimming C1: the export orchestration moved to useDiagnosticsExport)
    assert.ok(/const exportRequestDiagnostics = async \(/.test(diagnosticsExport));
    assert.ok(diagnosticsExport.includes('const requestDiagnosticsCount = computed'));
    assert.ok(diagnosticsExport.includes('const chatDiagnosticsCount = computed'));
    // Chat-only counter must be wired to a real category filter (never just
    // equal the all-records total — that would defeat plan B).
    assert.ok(/chatDiagnosticsCount[\s\S]{0,200}category === 'chat'/.test(diagnosticsExport));
    assert.ok(diagnosticsExport.includes('const writeClipboardText = async (text) => {'));
    // Both counters and the two export helpers are exposed in the setup
    // return (order-insensitive; setup() returns them as a plain object with
    // shorthand keys — just verify each textually).
    assert.ok(app.includes('requestDiagnosticsCount'));
    assert.ok(app.includes('chatDiagnosticsCount'));
    assert.ok(app.includes('exportRequestDiagnostics,'));
    // New: envelope helper is exposed and used (adds schemaVersion +
    // appVersion + buildType + recordCount to the exported payload).
    assert.ok(app.includes('buildDiagnosticsExportEnvelope'));
    assert.ok(app.includes('appVersion') && app.includes('buildType'));
    // 2026-09-04: run-log clear action (SettingsPanel 运行日志 → 清空) is backed
    // by RPHRequestDiagnostics.clear() through the exposed clearRequestDiagnostics.
    assert.ok(/const clearRequestDiagnostics = \(\) => {/.test(diagnosticsExport));
    assert.ok(diagnosticsExport.includes('\u786e\u5b9a\u8981\u6e05\u7a7a\u5168\u90e8\u8fd0\u884c\u65e5\u5fd7\u5417')); // 确定要清空全部运行日志吗
    assert.ok(diagnosticsExport.includes('diagnostics.clear()'));
    assert.ok(app.includes('clearRequestDiagnostics,'));
    // 2026-09-04: the journal is bridged into Vue reactivity via a revision
    // counter + onChange subscription so UI counters recompute after clear().
    // (arch slimming C1: the bridge lives in useDiagnosticsExport)
    assert.ok(diagnosticsExport.includes('RPHRequestDiagnostics.onChange'));
    assert.ok(diagnosticsExport.includes('journalRevision.value += 1'));
    assert.ok(requestDiagnostics.includes('const onChange = (listener) => {'));
    assert.ok(requestDiagnostics.includes('getRevision'));
    assert.ok(java.includes('public void clipboardWrite(PluginCall call)'));
    assert.ok(java.includes('clipboard.setPrimaryClip(ClipData.newPlainText('));
});

test('settings panel exposes the run-log block (export + clear + help) instead of the usage view', async () => {
    // 2026-09-04: the diagnostics export entry moved from the usage statistics
    // view to the Settings → 本机数据 accordion (below DataManager). The run-log
    // block is named 运行日志, shows both counters, an export button, a clear
    // button, and a round help toggle that expands the privacy note on click.
    assert.ok(settingsPanelHtml.includes('\u8fd0\u884c\u65e5\u5fd7')); // 运行日志
    assert.ok(settingsPanelHtml.includes('requestDiagnosticsCount'));
    assert.ok(settingsPanelHtml.includes('chatDiagnosticsCount'));
    assert.ok(settingsPanelHtml.includes('\u5176\u4e2d LLM \u5bf9\u8bdd')); // 其中 LLM 对话
    assert.ok(/exportRequestDiagnostics\('file'\)/.test(settingsPanelHtml));
    assert.ok(settingsPanelHtml.includes('\u5bfc\u51fa\u65e5\u5fd7')); // 导出日志
    assert.ok(settingsPanelHtml.includes('clearRequestDiagnostics'));
    assert.ok(settingsPanelHtml.includes('diagnosticsHelpOpen'));
    assert.ok(settingsPanelHtml.includes('\u4e0d\u542b\u804a\u5929\u660e\u6587')); // 不含聊天明文
    // The usage view must no longer carry the old diagnostics block/counters.
    assert.ok(!usagePanelHtml.includes('requestDiagnosticsCount'));
    assert.ok(!usagePanelHtml.includes('chatDiagnosticsCount'));
    assert.ok(!usagePanelHtml.includes('\u5bfc\u51fa\u8bca\u65ad\u65e5\u5fd7')); // 导出诊断日志
});

test('chat diagnostics record the pinned provider to spot mismatch with connection test', () => {
    // 2026-08-28: the connection test only probes the settings-page provider
    // (settings.apiUrl/apiKey) while chat uses the pinned chat provider; the
    // diagnostics payload must record which provider chat actually used.
    assert.ok(sender.includes('providerId: chatProviderForRequest.providerId,'));
    assert.ok(sender.includes('providerApiUrl: chatProviderForRequest.apiUrl,'));
    assert.ok(sender.includes('hasApiKey: !!chatProviderForRequest.apiKey'));
    // P0#2 (2026-09-04): real-device exports showed provider fields came out
    // as empty strings / null because buildCompatShell only read top-level
    // options, but the caller nests them inside the `payload` object too.
    // Sanitize gate must accept payload.nested OR top-level placement.
    assert.ok(/payload\.providerId/.test(requestDiagnostics), 'buildCompatShell does not read payload.providerId');
    assert.ok(/payload\.providerApiUrl/.test(requestDiagnostics), 'buildCompatShell does not read payload.providerApiUrl');
    assert.ok(/payload\.hasApiKey/.test(requestDiagnostics), 'buildCompatShell does not read payload.hasApiKey');
    // hasApiKey=false (unconfigured) is a useful trilean: don't flatten it.
    assert.ok(requestDiagnostics.includes('hasApiKeyRaw === null ? null : !!hasApiKeyRaw')
        || requestDiagnostics.includes('hasApiKey = hasApiKeyRaw === null ? null : !!hasApiKeyRaw'));
});

test('diagnostics scope sanitization drops character display names and non-identifier keys (P0#1)', () => {
    // Text-level contract: createActivityRecord MUST run scope through a
    // sanitizer before persisting.  Sanitizer must declare an explicit
    // whitelist of identifier keys and strip any non [A-Za-z0-9_-] chars from
    // string values (which converts CJK / emoji character names to "").
    assert.ok(/const SCOPE_ALLOWED_KEYS\s*=\s*Object\.freeze\(new Set\(/.test(requestDiagnostics));
    assert.ok(/sanitizeScope\s*=\s*\(raw\)\s*=>/.test(requestDiagnostics));
    assert.ok(requestDiagnostics.includes("scope: sanitizeScope(scope)"), 'createActivityRecord does not route scope through sanitizer');
    // Values are stripped with a conservative regex — CJK/emoji/spaces all go.
    assert.ok(requestDiagnostics.includes('[^A-Za-z0-9_\\-]') || requestDiagnostics.includes('[^A-Za-z0-9_-]'));
    // Caller source may still write characterName for local convenience (old
    // variable declarations don't hurt), but the JOURNAL ACTUAL WRITE must
    // depend solely on the gate above.  We confirm neither useMessageSender
    // nor useActiveToolPipeline bypass the gate by writing scope *directly*
    // to localStorage.  Both go through the public begin / start API.
    assert.ok(/RPHRequestDiagnostics\?\.start\(/s.test(sender));
    assert.ok(/RPHRequestDiagnostics\?\.begin\?\.\(/s.test(toolPipeline));
});
