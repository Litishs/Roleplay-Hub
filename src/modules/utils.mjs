import { RPHRuntimePolicy } from './runtime-policy.mjs';

/**
 * A version-4 shaped random id built from Math.random (not cryptographic).
 *
 * @returns {string}
 */
const generateUUID = () => {
                    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function(c) {
                        var r = Math.random() * 16 | 0, v = c == 'x' ? r : (r & 0x3 | 0x8);
                        return v.toString(16);
                    });
                };

// parseCot 的缓存以「完整正文」为 key。流式输出每 50ms flush 一次，一条 4000 字的
// 回复会依次产生几十上百个越来越长的前缀，每个都作为独立 key 持有一份完整字符串——
// 单条消息就是 O(n²) 的内存，而原先 2000 条的上限意味着最坏情况能囤下几十 MB。
//
// 两层缓存：
//  - 持久层：只收「已完成」的文本（LRU 有界），命中率高且总量可控；
//  - 易失层：单槽，服务生成中的消息。MessageList 一次渲染里会对同一条消息调用 3~5 次
//    parseCot，单槽就够消掉这些重复，而且天然不累积。
/**
 * What parseCot splits an assistant reply into.
 *
 * @typedef {Object} ParseCotResult
 * @property {string} cot Chain-of-thought text with "<" escaped outside code spans; '' when there is none.
 * @property {string} main Visible body with the chain-of-thought and a trailing system-directive block removed.
 * @property {string} sys Text of the trailing system-directive block; '' when there is none.
 * @property {boolean} isFinished False while an opening tag is still waiting for its closing tag.
 */

const parseCotCache = new RPHRuntimePolicy.LruCache(RPHRuntimePolicy.limits.parseCotCache);
/** @type {string | null} */
let volatileParseCotKey = null;
/** @type {ParseCotResult | null} */
let volatileParseCotValue = null;

/**
 * Splits an assistant reply into its chain of thought and visible body.
 * Finished texts are cached by their full text; a text that is still being
 * streamed (cacheable false) shares one single-slot cache instead.
 *
 * @param {string} text
 * @param {boolean} [cacheable=true] Set to false while the text is still growing.
 * @returns {ParseCotResult}
 */
const parseCot = (text, cacheable = true) => {
    if (!text) return { cot: '', main: '', sys: '', isFinished: false };
    if (cacheable) {
        if (parseCotCache.has(text)) return parseCotCache.get(text);
    } else if (volatileParseCotKey === text) {
        return volatileParseCotValue;
    }

    // 匹配 <think> 或 <cot> 标签，支持未闭合的情况
    // 优化正则：允许闭合标签中存在空格，防止因闭合标签格式不规范（如 </think >）导致正文被吞
    // 同时支持闭合标签缺失斜杠的情况（如 <cot>...<cot>），这是某些模型常见的错误输出
    const cotPattern = /<(think|cot)>([\s\S]*?)(?:<\/\s*\1\s*>|<\s*\1\s*>|$)/gi;
    let cotContent = '';
    let mainContent = text;
    let isFinished = false;

    // 提取 CoT 内容并从正文中移除
    mainContent = mainContent.replace(cotPattern, /**
     * @param {string} match
     * @param {string} tag
     * @param {string} content
     * @returns {string}
     */ (match, tag, content) => {
        // 对 CoT 的内容中的 < 符号进行转义，防止 DOMPurify 吞掉类似 <动作> 或 <thinking> 的标签
        // 通过跳过 ``` 和 ` 块，保证代码块的正常显示和复制功能
        const parts = content.split(/(```[\s\S]*?```|`[^`]+`)/);
        let escapedContent = parts.map((part, i) => {
            if (i % 2 === 1) return part; // 保留代码块原样
            return part.replace(/</g, "&lt;"); // 仅转义左括号，不影响 Markdown 的 > 引用块语法
        }).join('');

        cotContent += escapedContent;
        // 如果匹配项包含闭合标签，则认为思维链已结束
        if (match.includes('</') || (match.match(new RegExp('<' + tag + '>', 'gi')) || []).length > 1) {
            isFinished = true;
        }
        return '';
    });

    let sys = '';
    const sysMatch = mainContent.match(/\n\n\[系统指令:\s*([\s\S]*?)\]\s*$/);
    if (sysMatch) {
        sys = sysMatch[1];
        mainContent = mainContent.slice(0, sysMatch.index).trim();
    }

    const result = { cot: cotContent.trim(), main: mainContent.trim(), sys: sys, isFinished };
    if (cacheable) {
        parseCotCache.set(text, result);
    } else {
        // 覆盖单槽：上一帧的前缀立即失去引用，不会堆积。
        volatileParseCotKey = text;
        volatileParseCotValue = result;
    }
    return result;
};

export { generateUUID, parseCot };
globalThis.generateUUID = generateUUID;
globalThis.parseCot = parseCot;

// ---- Extracted from app.mjs setup() (Phase 2.3 utility extraction) ----
/**
 * Compact list time: month-day and hour-minute within the current year, the
 * year leading when it differs (the usage log rows used to carry full
 * `2026/12/28 14:58:02` stamps that crowded the model name).
 *
 * @param {number | string | Date} timestamp
 * @returns {string}
 */
export const formatTokenUsageTime = (timestamp) => {
    const date = new Date(timestamp);
    const sameYear = date.getFullYear() === new Date().getFullYear();
    // hourCycle h23, not hour12: false — the latter means h24 on some ICU
    // builds and prints midnight as "24:05".
    return date.toLocaleString('zh-CN', sameYear
        ? { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }
        : { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
};

/**
 * Shows a token total the way the per-request rows do — grouped digits below
 * one million, millions above — so 376 never reads as "0M"; a zero total or
 * zero report count shows as "0".
 *
 * @param {number} value
 * @param {number} reports
 * @returns {string}
 */
export const formatTokenAggregate = (value, reports) => reports > 0 && value >= 1000000
            ? `${Number((value / 1000000).toFixed(2))}M`
            : formatTokenCount(reports > 0 ? value : 0);

/**
 * @param {number} value
 * @returns {string}
 */
export const formatTokenCount = (value) => Number.isFinite(value) ? value.toLocaleString() : '0';

// Inline panel usage bar: compact "7.18k"-style token counts.
/**
 * @param {unknown} value Coerced with Number(); anything that is not a finite positive count shows as "0".
 * @returns {string}
 */
export const formatLatestTokenCount = (value) => {
    const count = Number(value);
    if (!Number.isFinite(count) || count <= 0) return '0';
    return count >= 1000 ? `${(count / 1000).toFixed(2)}k` : String(count);
};

/**
 * Groups a record type into the three filters of the usage panel. Every memory
 * call counts as memory work: the legacy summary/embedding requests, the
 * steward's `memory` entries and the retired `fact` extraction. Every UI
 * template analysis pass counts as variable work, batched or not. Anything
 * else (chat, tool continuations, unknown types) is main-chat traffic.
 * @param {string} type Record type of a token usage entry.
 * @returns {'chat' | 'memory' | 'variables'}
 */
export const getTokenUsageCategory = (type) => {
    if (['summary', 'embedding', 'memory', 'fact'].includes(type)) return 'memory';
    if (['ui_template', 'ui_template_batch'].includes(type)) return 'variables';
    return 'chat';
};

/**
 * The transient capture state the active tool scanner keeps on an assistant
 * message while a tool call is still being streamed.
 *
 * @typedef {Object} ActiveToolCaptureState
 * @property {boolean} [_activeToolCaptureActive]
 * @property {string} [_activeToolPendingText]
 * @property {string} [_activeToolPendingUiId]
 */

/**
 * Drops the streaming capture state from a message once its tool call has
 * been handed over or abandoned. A missing message is ignored.
 *
 * @param {ActiveToolCaptureState | null | undefined} message
 * @returns {void}
 */
export const cleanupActiveToolCaptureState = (message) => {
            if (!message) return;
            delete message._activeToolCaptureActive;
            delete message._activeToolPendingText;
            delete message._activeToolPendingUiId;
        };

/**
 * The fields of an active tool call (as produced by the active tool scanner)
 * that the text stripping helpers read.
 *
 * @typedef {Object} ActiveToolCallLike
 * @property {string} [raw] Raw source text of the call, removed from the message; read as '' when absent.
 * @property {number | null} [index] Offset of the call in the original text, when known.
 * @property {number | null} [mainIndex] Offset of the call in the text without its reason prefix, when known.
 */

/**
 * Removes the raw text of each tool call from a text. Calls are removed from
 * the last one backwards so earlier offsets stay valid.
 *
 * @param {unknown} text Coerced with String().
 * @param {ActiveToolCallLike[]} toolCalls
 * @returns {string}
 */
export const removeActiveToolCallRawsFromText = (text, toolCalls) => {
            let nextText = String(text || '');
            [...toolCalls]
                .sort((a, b) => (b.index ?? b.mainIndex ?? 0) - (a.index ?? a.mainIndex ?? 0))
                .forEach(toolCall => {
                    const index = Number.isFinite(toolCall.index) ? toolCall.index : nextText.indexOf(toolCall.raw);
                    if (index < 0) return;
                    nextText = `${nextText.slice(0, index)}${nextText.slice(index + String(toolCall.raw || '').length)}`;
                });
            return nextText;
        };

/**
 * Trims an assistant message's content down to what precedes its tool calls,
 * or removes each call's raw text when no call offset is known, and marks the
 * message to skip its reveal animation. Does nothing when there is no message
 * or no call.
 *
 * @param {{ content?: unknown, skipReveal?: boolean } | null | undefined} message
 * @param {ActiveToolCallLike[]} toolCalls
 * @returns {void}
 */
export const stripActiveToolCallsFromAssistant = (message, toolCalls) => {
            if (!message || !Array.isArray(toolCalls) || toolCalls.length === 0) return;
            const originalContent = String(message.content || '');
            const firstToolCallIndex = toolCalls
                .map(toolCall => Number.isFinite(toolCall.index) ? toolCall.index : originalContent.indexOf(toolCall.raw))
                .filter(index => index >= 0)
                .sort((a, b) => a - b)[0];
            const nextContent = (Number.isFinite(firstToolCallIndex)
                ? originalContent.slice(0, firstToolCallIndex)
                : toolCalls.reduce((content, toolCall) => content.replace(toolCall.raw, ''), originalContent))
                .replace(/\n{3,}/g, '\n\n')
                .trim();

            message.content = nextContent;
            message.skipReveal = true;
        };

/**
 * @param {unknown} value Coerced with String().
 * @returns {string}
 */
export const cleanActiveToolCallReason = (value) => String(value || '')
            .replace(/<\/\s*reason\s*>?\s*$/i, '')
            .trim();

/**
 * @param {unknown} value Coerced with String().
 * @returns {string}
 */
export const escapeRegexText = (value) => String(value || '').replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&');

/**
 * @param {unknown} text Coerced with String().
 * @returns {string} The text without fenced code blocks.
 */
export const stripCodeBlocksForToolDetection = (text) => String(text || '')
            .replace(/```[\s\S]*?```/g, '')
            .replace(/~~~[\s\S]*?~~~/g, '');

/**
 * @param {unknown} value Coerced with String() and trimmed of trailing punctuation.
 * @returns {string} The absolute http(s) URL, or '' when the value is not one.
 */
export const normalizeTavilyExtractUrl = (value) => {
            let text = String(value || '').trim().replace(/[，。；、）)\].,;]+$/g, '');
            if (!text) return '';
            if (/^www\./i.test(text)) text = `https://${text}`;
            try {
                const url = new URL(text);
                if (!['http:', 'https:'].includes(url.protocol)) return '';
                return url.href;
            } catch (err) {
                return '';
            }
        };

/**
 * Posts a JSON body to a Tavily endpoint with the bearer key.
 *
 * @param {string | URL} endpoint
 * @param {string} apiKey
 * @param {unknown} body Sent as JSON.
 * @param {AbortSignal} [signal]
 * @returns {Promise<{ response: Response, data: any }>} `data` is the parsed body, or {} when it is not JSON.
 */
export const requestTavily = async (endpoint, apiKey, body, signal) => {
            const response = await fetch(endpoint, {
                method: 'POST',
                headers: {
                    'Authorization': `Bearer ${apiKey}`,
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify(body),
                signal
            });
            const data = await response.json().catch(() => ({}));
            return { response, data };
        };

/**
 * Shortens a long text to a window around the first matched term; a text of
 * at most 1400 characters is returned as is.
 *
 * @param {unknown} text Coerced with String().
 * @param {readonly unknown[]} matchedTerms Terms to centre the window on; each is coerced with String().
 * @returns {string}
 */
export const buildKeywordToolSnippet = (text, matchedTerms) => {
            const source = String(text || '').trim();
            if (source.length <= 1400) return source;
            const lowerSource = source.toLowerCase();
            const firstIndex = matchedTerms
                .map(term => lowerSource.indexOf(String(term || '').toLowerCase()))
                .filter(index => index >= 0)
                .sort((a, b) => a - b)[0] ?? 0;
            const start = Math.max(0, firstIndex - 420);
            const end = Math.min(source.length, firstIndex + 900);
            return `${start > 0 ? '...' : ''}${source.slice(start, end).trim()}${end < source.length ? '...' : ''}`;
        };

export const yieldToBrowser = () => new Promise(resolve => setTimeout(resolve, 0));

/**
 * Runs `worker` over every item with at most `limit` calls in flight. The
 * results keep the order of the items.
 *
 * @template Item
 * @template Result
 * @param {readonly Item[]} items
 * @param {number} limit Values below 1 (or not numeric) run one item at a time.
 * @param {(item: Item, index: number) => Promise<Result> | Result} worker
 * @returns {Promise<Result[]>}
 */
export const runWithConcurrency = async (items, limit, worker) => {
            const results = new Array(items.length);
            let nextIndex = 0;
            const runnerCount = Math.min(Math.max(1, Number(limit) || 1), items.length);
            const runners = Array.from({ length: runnerCount }, async () => {
                while (nextIndex < items.length) {
                    const index = nextIndex++;
                    results[index] = await worker(items[index], index);
                }
            });
            await Promise.all(runners);
            return results;
        };

/**
 * Probes an API once and records the outcome in the two given refs.
 * `status.value` becomes 'checking', then 'connected' or 'error'; `latency.value`
 * is only written on success.
 *
 * @param {{ value: string }} status Ref holding the connection state.
 * @param {{ value: number }} latency Ref holding the round-trip time in milliseconds.
 * @param {string} label Used in the warning logged when the probe throws.
 * @param {(signal: AbortSignal) => Promise<Response>} request The probe; it is aborted after 10 seconds.
 * @param {(response: Response) => boolean} [isConnected] Defaults to `response.ok`.
 * @returns {Promise<void>}
 */
export const checkConnectionStatus = async (status, latency, label, request, isConnected = response => response.ok) => {
            status.value = 'checking';
            const controller = new AbortController();
            const timeoutId = setTimeout(() => controller.abort(), 10000);
            const startTime = performance.now();
            try {
                const response = await request(controller.signal);
                if (!isConnected(response)) {
                    status.value = 'error';
                    return;
                }
                status.value = 'connected';
                latency.value = Math.round(performance.now() - startTime);
            } catch (error) {
                console.warn(`${label} Status Check Failed:`, error);
                status.value = 'error';
            } finally {
                clearTimeout(timeoutId);
            }
        };

/**
 * Folds a native reasoning block away the first time it appears, unless the
 * user has already toggled it or it was folded before.
 *
 * @param {{
 *     role?: string,
 *     reasoning?: string,
 *     isReasoningOpen?: boolean,
 *     isReasoningUserToggled?: boolean,
 *     isReasoningAutoCollapsed?: boolean
 * } | null | undefined} message
 * @returns {void}
 */
export const collapseNativeReasoning = (message) => {
            if (message && message.role === 'assistant' && typeof message.reasoning === 'string' && message.reasoning.trim()) {
                if (message.isReasoningUserToggled || message.isReasoningAutoCollapsed) return;
                message.isReasoningOpen = false;
                message.isReasoningAutoCollapsed = true;
            }
        };

/**
 * The flag is what tells a caller that the error came from the API rather
 * than from the app itself.
 *
 * @typedef {Error & { isApiError: boolean }} ApiError
 */

/**
 * @param {string} message
 * @returns {never}
 */
export const throwApiError = (message) => {
            const error = /** @type {ApiError} */ (new Error(message));
            error.isApiError = true;
            throw error;
        };

/**
 * @param {unknown} detail A string is returned as is; anything else is pretty-printed as JSON.
 * @returns {string}
 */
export const stringifyErrorDetail = (detail) => {
            if (detail === null || detail === undefined) return '';
            if (typeof detail === 'string') return detail;
            try {
                return JSON.stringify(detail, null, 2);
            } catch (e) {
                return String(detail);
            }
        };

export const yieldToUi = () => new Promise(resolve => {
            if (typeof requestAnimationFrame === 'function') {
                requestAnimationFrame(() => setTimeout(resolve, 0));
            } else {
                setTimeout(resolve, 0);
            }
        });

/**
 * @param {unknown} text Coerced with String().
 * @returns {string}
 */
export const stripUiTemplateContextInjection = (text) => String(text || '')
            .replace(/<ui_template_state_context>[\s\S]*?<\/ui_template_state_context>/gi, '')
            .replace(/<ui_template_state_context>[\s\S]*$/gi, '');

/**
 * @param {unknown} [schema] A string is returned as is; anything else is pretty-printed as JSON.
 * @returns {string}
 */
export const stringifyUiSchema = (schema) => {
            if (!schema) return '';
            return typeof schema === 'string' ? schema : JSON.stringify(schema, null, 2);
        };

/**
 * @param {{ tagName?: string, type?: string } | null | undefined} el An element-like value; anything without a tag name is not editable.
 * @returns {boolean} True for text inputs and textareas only.
 */
export const isEditableElement = (el) => {
            if (!el || !el.tagName) return false;
            const tag = el.tagName.toLowerCase();
            if (tag === 'input') {
                const t = String(el.type || 'text').toLowerCase();
                if (['hidden', 'radio', 'checkbox', 'button', 'submit', 'reset', 'file', 'image', 'color', 'range', 'password'].includes(t)) return false;
                return true;
            }
            return tag === 'textarea';
        };

// 角色卡 executable-html iframe 与宿主之间的消息通道标识。iframe 以不含
// allow-same-origin 的 sandbox 运行（源为 opaque），双方只能靠 postMessage 通信，
// 这个常量用于两侧握手：卡片侧由 buildExecutableHtmlDocument 注入，宿主侧由
// app.mjs 的 handleExecutableFrameMessage 校验。
export const EXECUTABLE_FRAME_CHANNEL = 'rph-executable-frame';

// 宿主 → 卡片方向的消息标识（卡片侧同样由 buildExecutableHtmlDocument 注入，
// 宿主侧见 app.mjs 的 remeasureExecutableFrames）。目前只有一种消息：remeasure，
// 让卡片立刻重量一次高度——页面从隐藏恢复可见时宿主会广播它，因为卡片自己的
// 触发时机（load / resize / visibilitychange）在不产帧的环境里可能一个都没跑。
export const EXECUTABLE_HOST_CHANNEL = 'rph-executable-host';

// 角色卡 / UI 模板 executable-html iframe 的统一 sandbox（app.mjs 与
// ui-template-frame.mjs 共用这一份字面量）。刻意不含 allow-same-origin：
// srcdoc 文档本来会继承父文档的源，配上 allow-scripts 等于完全没有隔离——
// 脚本能读到 window.__RPH__、RPHStorage、Capacitor 插件桥，也就是 API Key
// 和整个聊天库。同理不含 allow-top-navigation*（劫持 WebView 导航）和
// allow-popups-to-escape-sandbox（弹窗脱离沙箱约束）。
export const EXECUTABLE_FRAME_SANDBOX = 'allow-scripts allow-forms allow-popups allow-modals allow-downloads allow-pointer-lock allow-presentation';

// 宿主受理帧自报高度的下限（app.mjs 的 handleExecutableFrameMessage 与
// ui-template-frame.mjs 的面板起始高度共用这一份）。空报（正文未解析完，恒为
// shim 的 +4 兜底，即 4px）不得落地：落地即死亡螺旋——帧被压到 4px 后宿主
// 不再渲染它，rAF 停摆，真报永远发不出来（2026-12-15 状态栏坞关坞重建帧
// 实测）。忽略空报让帧停在挂载高度上等真报。24 与坞侧 minFittedCardHeight
// 同语义（低于它的卡高不可信）。
export const EXECUTABLE_FRAME_MIN_REPORT = 24;

/**
 * Wraps a card's HTML in a full sandboxed document with the host messaging
 * shim. A document that already has a head or html tag is decorated in place.
 *
 * @param {string} rawHtml
 * @param {{ transparentBaseline?: boolean, dark?: boolean }} [options] `transparentBaseline` true keeps the document background transparent (UI template panels); `dark` true (with it) declares a dark colour scheme and a light baseline text colour, for a host page in dark theme.
 * @returns {string}
 */
export const buildExecutableHtmlDocument = (rawHtml, options = {}) => {
            const { transparentBaseline = false, dark = false } = options;
            const metaViewport = '<meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no">';
            // 卡片文档的浅色基线（2026-11-26）。卡片是作者按浅色主题写的独立沙箱：
            // body 通常不带背景、文字多为深色（#111827 之类）。应用切成深色主题时，
            // 宿主 iframe 外壳若跟着变深，就会出现「深底深字」。这里显式给卡片文档
            // 一个白底 + 深色默认文字，让卡片在两种主题下都按自己的浅色设计呈现；
            // 想适配深色的卡片本来就会自己写背景与颜色，这两条会被覆盖。
            // UI 模板面板（transparentBaseline）例外：它们在 shadow DOM 时代是透明
            // 底、跟随宿主卡片背景，白底会在深色模式下突兀。
            // A panel document must also match the host page's colour scheme.
            // Measured on the Android WebView 2026-12-26
            // (documents/架构瘦身/device-frame-pixel-probe.mjs): a child frame
            // composites transparently only while its used color-scheme equals
            // the host's; on a mismatch the WebView paints the frame canvas in
            // the frame's own scheme, so a default (light) panel in a dark page
            // turned solid white. A sandboxed srcdoc document inherits nothing
            // across the boundary, so the host states the scheme here, with a
            // text colour that reads on the dark surface it shows through to.
            const lightBaseline = transparentBaseline
                ? (dark ? 'html,body{background:transparent;color:#f5f5f5;color-scheme:dark;}' : 'html,body{background:transparent;color:#111827;}')
                : 'html,body{background:#ffffff;color:#111827;}';
            const hudCSS = '.sinan-hud{display:flex;flex-wrap:wrap;gap:8px;margin-top:12px;padding:12px;background:linear-gradient(to bottom right,rgba(255,255,255,0.9),rgba(255,255,255,0.6));border-radius:12px;border:1px solid rgba(0,0,0,0.08);backdrop-filter:blur(4px)}.char-card{flex:1 1 140px;background:#fff;padding:10px;border-radius:8px;border-left:4px solid #ddd;box-shadow:0 2px 6px rgba(0,0,0,0.04);display:flex;flex-direction:column;gap:4px;font-size:12px;position:relative;overflow:hidden;transition:transform 0.2s}.char-card:hover{transform:translateY(-2px);box-shadow:0 4px 8px rgba(0,0,0,0.1)}.char-name{font-weight:700;font-size:14px;color:#374151;display:flex;justify-content:space-between;align-items:center}.char-mood{color:#6b7280;font-size:12px}.char-loc{color:#9ca3af;font-size:11px;margin-top:auto;padding-top:4px}.bar-bg{height:4px;background:#f3f4f6;border-radius:2px;overflow:hidden;margin-top:6px}.bar-fill{height:100%;background:#10b981;border-radius:2px}.c-tongqiu{border-left-color:#f59e0b}.c-tongqiu .bar-fill{background:#f59e0b}.c-yufan{border-left-color:#3b82f6}.c-yufan .bar-fill{background:#3b82f6}.c-linghu{border-left-color:#8b5cf6}.c-linghu .bar-fill{background:#8b5cf6}.c-chongtian{border-left-color:#ef4444}.c-chongtian .bar-fill{background:#ef4444}';
            const resetStyle = '<style>html,body{margin:0!important;padding:0!important;width:100%!important;height:auto!important;min-height:auto!important;word-wrap:break-word!important;box-sizing:border-box!important;overflow:hidden!important;}' + lightBaseline + '::-webkit-scrollbar{display:none;}*,*::before,*::after{box-sizing:inherit!important;}img,video,canvas,svg{max-width:100%!important;height:auto!important;}table{display:block!important;overflow-x:auto!important;max-width:100%!important;}pre{white-space:pre-wrap!important;word-wrap:break-word!important;max-width:100%!important;}.container,.reality-panel,.app-container{max-width:100%!important;width:100%!important;margin:0!important;border-radius:0!important;box-shadow:none!important;border:none!important;height:auto!important;min-height:0!important;}body>div:first-child{margin:0!important;max-width:100%!important;height:auto!important;min-height:0!important;}#app{height:auto!important;min-height:auto!important;}.bottom-safe{display:none!important;height:0!important;min-height:0!important;margin:0!important;padding:0!important;}' + hudCSS + '</style>';
            // 绝对化 jQuery 地址：opaque 源的 srcdoc 文档解析相对 URL 时不再有可靠的
            // base，直接用宿主 location 拼出绝对地址，避免卡片里的 $ 变成 undefined。
            const jqueryUrl = typeof location !== 'undefined' && location.href
                ? new URL('/assets/vendor/jquery.min.js', location.href).href
                : '/assets/vendor/jquery.min.js';
            // <${'/'}script> below assembles the closing tag so this bundle never
            // carries a literal, escaped </script> sequence (identical output).
            const jqueryScript = `<script src="${jqueryUrl}" defer><${'/'}script>`;
            // 卡片文档与宿主之间只有 postMessage 一条通道。iframe 的 sandbox 不含
            // allow-same-origin（见 app.mjs 的 htmlIframeSandbox），所以 window.parent、
            // window.frameElement 在这里都够不到宿主：高度上报、焦点上报、triggerSlash
            // 全部改走消息。宿主侧的校验与派发见 app.mjs 的 handleExecutableFrameMessage。
            const scriptShim = `
                <script>
                    var RPH_FRAME_CHANNEL = ${JSON.stringify(EXECUTABLE_FRAME_CHANNEL)};
                    function postToHost(payload) {
                        try {
                            payload.source = RPH_FRAME_CHANNEL;
                            window.parent.postMessage(payload, '*');
                        } catch (e) {}
                    }

                    window.triggerSlash = function(text) {
                        if (!text) return;
                        postToHost({ type: 'slash', command: String(text) });
                    };

                    let lastHeight = 0;
                    let rafPending = false;
                    // Measured on the spot. A host that is not producing frames
                    // (a hidden tab, a throttled preview pane, a frame the host
                    // stopped rendering) never ticks requestAnimationFrame, and a
                    // report that waits for one never leaves — the card then sits
                    // at the frame's default height for good. The frame callback
                    // only adds a second pass once the card has laid out.
                    function measureHeight() {
                        var body = document.body;
                        var html = document.documentElement;
                        if (!body || !html) return;
                        var maxBottom = 0;
                        for (var i = 0; i < body.children.length; i++) {
                            var child = body.children[i];
                            if (child.tagName === 'SCRIPT' || child.tagName === 'STYLE' || child.tagName === 'LINK') continue;
                            var style = window.getComputedStyle(child);
                            if (style.position === 'fixed') continue;
                            var rect = child.getBoundingClientRect();
                            var itemMax = Math.max(rect.bottom, child.offsetTop + child.offsetHeight);
                            if (itemMax > maxBottom) maxBottom = itemMax;
                        }
                        var bodyStyle = window.getComputedStyle(body);
                        var marginBottom = parseFloat(bodyStyle.marginBottom) || 0;
                        var newHeight = Math.max(maxBottom + marginBottom, body.scrollHeight) + 4;
                        if (Math.abs(newHeight - lastHeight) > 0) {
                            lastHeight = newHeight;
                            postToHost({ type: 'height', value: newHeight });
                        }
                    }
                    function updateHeight() {
                        measureHeight();
                        if (rafPending) return;
                        rafPending = true;
                        requestAnimationFrame(function() {
                            rafPending = false;
                            measureHeight();
                        });
                    }
                    // The host asks for a fresh measurement when it cannot know
                    // whether this frame's own triggers ran — a page shown again
                    // after being hidden, for one. Any other message is ignored.
                    window.addEventListener('message', function(event) {
                        var data = event.data;
                        if (data && data.source === ${JSON.stringify(EXECUTABLE_HOST_CHANNEL)} && data.type === 'remeasure') updateHeight();
                    });

                    // 卡片内输入框聚焦时宿主要收起底部聊天输入栏，避免遮挡。父文档收不到
                    // iframe 内的 focus 事件，所以在这里监听后上报。
                    function isEditable(el) {
                        if (!el) return false;
                        var tag = el.tagName;
                        // SELECT 不算可编辑：它唤起的是系统原生选择弹窗（没有软键盘需要
                        // 让位），且弹窗关闭后 WebView 未必补发 focusout——2026-12-06
                        // 真机实测（卡 02）：下拉一开输入坞就收起且不再回来，只能重进
                        // 视图复位。INPUT/TEXTAREA 不存在这个弹层问题。
                        if (tag === 'INPUT' || tag === 'TEXTAREA') return true;
                        return el.isContentEditable === true;
                    }
                    document.addEventListener('focusin', function(event) {
                        if (isEditable(event.target)) postToHost({ type: 'focus', editable: true });
                    }, true);
                    document.addEventListener('focusout', function(event) {
                        if (!isEditable(event.relatedTarget)) postToHost({ type: 'focus', editable: false });
                    }, true);

                    window.addEventListener('load', function() {
                        updateHeight();
                        setTimeout(updateHeight, 200);
                        setTimeout(updateHeight, 1000);
                    });
                    // A frame RE-created by the host (the status dock lifting a
                    // card out and putting it back; a branch switch re-rendering
                    // the log) can reach readyState complete without ever firing
                    // its load event — verified on a real browser 2026-12-15:
                    // the document parses, the shim runs, but the load-gated
                    // chain never fires, so the host never hears a height and
                    // the card sits at the iframe default, clipped and blank.
                    // These timer retries do not depend on the load event; the
                    // early ones may report the empty parse (~4px, which the
                    // host ignores), the later ones report the laid-out card.
                    setTimeout(updateHeight, 60);
                    setTimeout(updateHeight, 300);
                    setTimeout(updateHeight, 1200);
                    // A window measured while occluded (rAF never ticked, the posts
                    // above never ran) re-measures when it becomes visible again.
                    document.addEventListener('visibilitychange', updateHeight);
                    window.addEventListener('resize', updateHeight);
                    window.addEventListener('click', function(event) {
                        var slashTarget = event.target && event.target.closest && event.target.closest('[data-slash]');
                        if (slashTarget) {
                            event.preventDefault();
                            var command = slashTarget.getAttribute('data-slash');
                            if (command) window.triggerSlash(command);
                        }
                        var start = Date.now();
                        var tick = function() {
                            if (Date.now() - start >= 600) return;
                            updateHeight();
                            requestAnimationFrame(tick);
                        };
                        tick();
                    });
                    window.addEventListener('DOMContentLoaded', function() {
                        document.querySelectorAll('img').forEach(function(img) {
                            img.addEventListener('load', updateHeight);
                        });
                        updateHeight();
                    });
                    if (window.ResizeObserver) {
                        var ro = new ResizeObserver(updateHeight);
                        if (document.body) ro.observe(document.body);
                    } else {
                        setInterval(updateHeight, 1000);
                    }
                    if (document.readyState === 'complete') updateHeight();
                <${'/'}script>

            `;

            let content = rawHtml || '';
            const trimmed = content.trim();
            if (/^\s*(<!doctype|<html)/i.test(trimmed)) {
                const headRegex = /<head(\s[^>]*)?>/i;
                const htmlRegex = /<html(\s[^>]*)?>/i;
                if (headRegex.test(content)) {
                    return content.replace(headRegex, /**
                     * @param {string} match
                     * @returns {string}
                     */ (match) => match + metaViewport + resetStyle + jqueryScript + scriptShim);
                }
                if (htmlRegex.test(content)) {
                    return content.replace(htmlRegex, /**
                     * @param {string} match
                     * @returns {string}
                     */ (match) => match + '<head>' + metaViewport + resetStyle + jqueryScript + scriptShim + '</head>');
                }
                return metaViewport + resetStyle + jqueryScript + scriptShim + content;
            }

            return `<!DOCTYPE html>
<html>
<head>
${metaViewport}
${resetStyle}
${jqueryScript}
${scriptShim}
</head>
<body>
${content}
</body>
</html>`;
        };

/**
 * The function returned by debounce: the debounced call plus a flush method.
 *
 * @template {any[]} Args A tuple type: the arguments of the wrapped function.
 * @template Result
 * @typedef {{ (this: any, ...args: Args): void, flush(): Result | undefined }} DebouncedFunction
 */

/**
 * Delays calls to `fn` until `delay` milliseconds have passed without a new
 * call; only the latest arguments are used. The returned function has a
 * `flush()` that runs a pending call immediately and returns its result, or
 * undefined when nothing is pending.
 *
 * @template {any[]} Args
 * @template Result
 * @param {(...args: Args) => Result} fn
 * @param {number} delay
 * @returns {DebouncedFunction<Args, Result>}
 */
export const debounce = (fn, delay) => {
            /** @type {ReturnType<typeof setTimeout> | null | undefined} */
            let timeoutId;
            /** @type {Args | null} */
            let pendingArgs = null;
            const debounced = /** @type {DebouncedFunction<Args, Result>} */ ((...args) => {
                pendingArgs = args;
                clearTimeout(timeoutId);
                timeoutId = setTimeout(() => {
                    const callArgs = pendingArgs;
                    pendingArgs = null;
                    fn(...callArgs);
                }, delay);
            });
            // Run a pending invocation immediately and cancel the timer. Used
            // by the background flush (flushAllPendingWrites): anything still
            // inside the debounce window is lost if Android kills the WebView
            // renderer of a backgrounded app. No-op when nothing is pending;
            // returns the debounced function's result when it ran.
            debounced.flush = () => {
                if (pendingArgs === null) return undefined;
                clearTimeout(timeoutId);
                timeoutId = null;
                const callArgs = pendingArgs;
                pendingArgs = null;
                return fn(...callArgs);
            };
            return debounced;
        };

export const isDesktopSidebarViewport = () => window.matchMedia('(min-width: 768px)').matches;

// Drag-sortable viewport (Tailwind md, 640px): flat-list drag handles are
// desktop-only — touch drag fights scrolling on phones, which sort through
// the in-card up/down buttons instead (2026-12-06 presets decision).
// Viewport queries live here in utils, matching isDesktopSidebarViewport;
// app.mjs keeps zero direct matchMedia calls (motion singleton rule).
export const isDragSortViewport = () => typeof window !== 'undefined' && window.matchMedia('(min-width: 640px)').matches;

/**
 * The first value that reads as a finite, non-negative number, rounded.
 *
 * null, undefined and '' mean "not reported" and are skipped. Number(null)
 * and Number('') are 0, so reading them would turn a count the provider left
 * empty into a reported zero (a null cache count then counted as a cache miss).
 *
 * @param {...unknown} values
 * @returns {number | null} null when no value reads as a number.
 */
export const readUsageNumber = (...values) => {
            for (const value of values) {
                if (value === null || value === undefined || value === '') continue;
                const number = Number(value);
                if (Number.isFinite(number) && number >= 0) return Math.round(number);
            }
            return null;
        };

/**
 * Token usage of one API response, after normalization. Every count is null
 * when the provider did not report it.
 *
 * @typedef {Object} ApiUsage
 * @property {number | null} inputTokens
 * @property {number | null} outputTokens
 * @property {number | null} totalTokens
 * @property {number | null} cacheReadTokens
 * @property {number} cacheWriteTokens Absent in the report counts as 0.
 * @property {number | null} reasoningTokens
 * @property {boolean} reported False when the provider reported no count at all.
 */

/**
 * A provider's usage object as it arrives. Providers name the same counts
 * differently, so the fields are open.
 *
 * @typedef {Record<string, any>} ApiUsageReport
 */

/**
 * Reads the token counts out of a provider's usage object (OpenAI, Anthropic
 * and Gemini field names are all read).
 *
 * @param {ApiUsageReport | null | undefined} [usage]
 * @returns {ApiUsage}
 */
export const normalizeApiUsage = (usage) => {
            const source = /** @type {ApiUsageReport} */ (usage && typeof usage === 'object' ? usage : {});
            const promptDetails = source.prompt_tokens_details || source.input_tokens_details || {};
            const completionDetails = source.completion_tokens_details || source.output_tokens_details || {};
            const cacheReadTokens = readUsageNumber(
                promptDetails.cached_tokens,
                promptDetails.cache_read_tokens,
                source.cache_read_input_tokens,
                source.cache_read_tokens,
                source.cachedContentTokenCount,
                source.cached_content_token_count
            );
            const reportedCacheWriteTokens = readUsageNumber(
                promptDetails.cache_creation_tokens,
                promptDetails.cache_write_tokens,
                source.cache_creation_input_tokens,
                source.cache_creation_tokens,
                source.cache_write_input_tokens,
                source.cache_write_tokens
            );
            const cacheWriteTokens = reportedCacheWriteTokens ?? 0;
            const promptTokens = readUsageNumber(
                source.prompt_tokens,
                source.promptTokenCount,
                source.inputTokenCount
            );
            const nativeInputTokens = readUsageNumber(source.input_tokens);
            const inputTokens = promptTokens !== null
                ? promptTokens
                : nativeInputTokens !== null
                    ? nativeInputTokens + (cacheReadTokens || 0) + (cacheWriteTokens || 0)
                    : null;
            const outputTokens = readUsageNumber(
                source.completion_tokens,
                source.output_tokens,
                source.candidatesTokenCount,
                source.outputTokenCount
            );
            const reasoningTokens = readUsageNumber(
                completionDetails.reasoning_tokens,
                source.reasoning_tokens,
                source.thoughtsTokenCount
            );
            let totalTokens = readUsageNumber(source.total_tokens, source.totalTokenCount);
            if (totalTokens === null && (inputTokens !== null || outputTokens !== null)) {
                totalTokens = (inputTokens || 0) + (outputTokens || 0);
            }
            const reported = [inputTokens, outputTokens, totalTokens, cacheReadTokens, reasoningTokens, reportedCacheWriteTokens]
                .some(value => value !== null);
            return { inputTokens, outputTokens, totalTokens, cacheReadTokens, cacheWriteTokens, reasoningTokens, reported };
        };

/**
 * The part of a conversation-turn snapshot (built by app.mjs's
 * buildConversationTurnSnapshot) that turn lookup reads.
 *
 * @typedef {Object} ConversationTurnSnapshotLike
 * @property {Array<{ turn: number, sourceIndexes?: number[], endIndex: number }>} [turns]
 */

/**
 * @param {ConversationTurnSnapshotLike | null | undefined} snapshot
 * @param {number} index Index of a message in the snapshot's messages.
 * @returns {number} The 1-based turn number; when no turn lists the index, one past the turns that end before it.
 */
export const getConversationTurnAtIndexFromSnapshot = (snapshot, index) => {
            if (!Number.isFinite(index) || index < 0) return null;
            const turns = Array.isArray(snapshot?.turns) ? snapshot.turns : [];
            const matchedTurn = turns.find(turn => (turn.sourceIndexes || []).includes(index));
            if (matchedTurn) return matchedTurn.turn;
            const previousTurns = turns.filter(turn => turn.endIndex < index).length;
            return previousTurns + 1;
        };

/**
 * @param {unknown} text Coerced with String().
 * @param {number} [spaces=0]
 * @returns {string}
 */
export const indentXmlText = (text, spaces = 0) => {
            const prefix = ' '.repeat(Math.max(0, spaces));
            return String(text || '')
                .split(/\r?\n/)
                .map(line => `${prefix}${line}`)
                .join('\n');
        };

/**
 * @param {unknown} value Coerced with String(); null and undefined become ''.
 * @returns {string}
 */
export const escapeXmlText = (value) => String(value ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;');

/**
 * @param {unknown} value Coerced with String(); null and undefined become ''.
 * @returns {string}
 */
export const escapeXmlAttribute = (value) => String(value ?? '')
            .replace(/&/g, '&amp;')
            .replace(/"/g, '&quot;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;');

/**
 * @param {unknown} role Compared as a string; anything that is not one of the three role names gives 'system'.
 * @returns {'system' | 'user' | 'assistant'}
 */
export const normalizePresetRole = (role) => (
            ['system', 'user', 'assistant'].includes(/** @type {string} */ (role)) ? (/** @type {'system' | 'user' | 'assistant'} */ (role)) : 'system'
        );

/**
 * Estimates token count from character and word counts (CJK characters,
 * ASCII words and other characters are weighted differently).
 *
 * @param {unknown} text Coerced with String().
 * @returns {number}
 */
export const estimateTokens = (text) => {
            const source = String(text || '');
            if (!source) return 0;
            const cjk = (source.match(/[\u4e00-\u9fff\u3400-\u4dbf\uf900-\ufaff]/g) || []).length;
            const asciiWords = (source
                .replace(/[\u4e00-\u9fff\u3400-\u4dbf\uf900-\ufaff]/g, ' ')
                .match(/[A-Za-z0-9_]+/g) || []).length;
            const other = source.length - cjk - (source.match(/[A-Za-z0-9_]+/g) || []).join('').length;
            return Math.max(0, Math.ceil(cjk * 0.8 + asciiWords * 1.3 + other * 0.2));
        };

export const isMobileViewport = () => (
            (window.matchMedia && window.matchMedia('(max-width: 768px)').matches)
            || window.innerWidth <= 768
        );

/**
 * @param {HTMLElement | null | undefined} element A textarea or any other styled element; anything without those fields is ignored.
 * @returns {void}
 */
export const resizeChatInputElement = (element) => {
            if (!element) return;
            if (element.tagName === 'TEXTAREA') {
                const computed = getComputedStyle(element);
                const maxHeight = parseInt(computed.maxHeight, 10) || 260;
                element.style.height = 'auto';
                // 不再强制 44px 下限：单行高度交给内容 + CSS min-h 决定，
                // 让输入框只比一行文字略高，避免视觉上偏高。
                const nextHeight = Math.min(element.scrollHeight, maxHeight);
                element.style.height = `${nextHeight}px`;
                const overflow = element.scrollHeight > maxHeight;
                element.style.overflowY = overflow ? 'auto' : 'hidden';
                // 内容超出最大高度时把视图滚到底部，让光标行（在末尾）保持可见，
                // 否则 textarea 进入滚动模式但视图停顶部，新输入的字被遮挡。
                // 部分 Android WebView 在 overflow 切换当帧不可滚动，补一次 rAF 确保生效。
                if (overflow) {
                    element.scrollTop = element.scrollHeight;
                    requestAnimationFrame(() => {
                        element.scrollTop = element.scrollHeight;
                    });
                }
            } else if (element.style.height) {
                element.style.height = '';
            }
        };

// The built-in placeholder avatar every new character starts with (an inline
// SVG stored as-is; persisted copies land in ".bin" media files).
export const DEFAULT_AVATAR = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAxMDAgMTAwIj48cmVjdCB3aWR0aD0iMTAwIiBoZWlnaHQ9IjEwMCIgZmlsbD0iI2U1ZTdlYiIvPjwvc3ZnPg==';

/**
 * True when an avatar value is the built-in placeholder. Such values never
 * render as an image: the UI shows the name's first letter in a colored
 * circle instead (2026-12-22, the maintainer's call — until the media
 * Content-Type sniff landed the placeholder never decoded, so the letter
 * circle is what users had been seeing all along).
 * @param {unknown} avatar Avatar value from a character, message or user.
 * @returns {boolean} True when the value is the built-in placeholder.
 */
export const isDefaultAvatar = (avatar) => avatar === DEFAULT_AVATAR;

/**
 * Read a File as a data: URL (a chat image attachment before compression).
 * Rejects when the browser cannot read the file.
 * @param {Blob} file The file the user picked.
 * @returns {Promise<string>} The data: URL.
 */
export const readFileAsDataUrl = (file) => /** @type {Promise<string>} */ (new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(/** @type {string} */ (reader.result));
    reader.onerror = () => reject(new Error('图片读取失败'));
    reader.readAsDataURL(file);
}));
