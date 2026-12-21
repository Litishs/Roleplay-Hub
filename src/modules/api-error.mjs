// Error and timeout helpers shared by the send pipeline, memory requests and image recognition.

import { stringifyErrorDetail } from './utils.mjs';

/**
 * Anything a provider (or our own fetch wrapper) may hand back: the HTTP
 * status may sit at the top level or under `error`, which is itself either
 * a string or an object.
 *
 * @typedef {Record<string, any>} ApiErrorPayload
 */

/**
 * Picks the first numeric-looking status from a provider payload (top level
 * first, then nested under `error`), falling back to the caller's status.
 *
 * @param {ApiErrorPayload | null | undefined} payload
 * @param {unknown} fallbackStatus Used when the payload carries no usable status.
 * @returns {string} Empty when no candidate looks numeric (a falsy match
 *   such as 0 also degrades to '' because the `|| ''` sits outside find()).
 */
export const getApiErrorStatus = (payload, fallbackStatus) => {
    const candidates = [
        payload?.status,
        payload?.statusCode,
        payload?.code,
        payload?.error?.status,
        payload?.error?.statusCode,
        payload?.error?.code,
        fallbackStatus
    ];
    return candidates.find(value => value !== undefined && value !== null && value !== '' && /^\d+$/.test(String(value))) || '';
};

/**
 * Formats the user-facing error text: an optional `API Error: <status>` line
 * above the detail; an empty detail degrades to a generic fallback.
 *
 * @param {unknown} status Rendered only when it is not undefined/null/empty.
 * @param {unknown} detail Non-strings are pretty-printed by stringifyErrorDetail.
 * @returns {string}
 */
export const formatApiErrorMessage = (status, detail) => {
    const lines = [];
    if (status !== undefined && status !== null && status !== '') {
        lines.push(`API Error: ${status}`);
    }
    const detailText = stringifyErrorDetail(detail).trim();
    lines.push(detailText || '请求失败');
    return lines.join('\n');
};

/**
 * Builds the user-facing message for a failed API response: the status plus
 * whichever detail field the provider filled (`error` as a string, an error
 * object, or top-level message/detail). Empty when there is no detail.
 *
 * @param {ApiErrorPayload | null | undefined} payload
 * @param {string} [fallbackStatus='']
 * @returns {string}
 */
export const extractApiErrorMessage = (payload, fallbackStatus = '') => {
    if (!payload || typeof payload !== 'object') return '';
    const error = payload.error;
    const status = getApiErrorStatus(payload, fallbackStatus);
    if (typeof error === 'string') return formatApiErrorMessage(status, error);
    if (error && typeof error === 'object') {
        const detail = error.message || error.detail || payload.message || payload.detail || error;
        return formatApiErrorMessage(status, detail);
    }
    const detail = payload.message || payload.detail;
    if (!detail) return '';
    return formatApiErrorMessage(status, detail);
};

/**
 * Builds an AbortError DOMException when the environment provides the
 * constructor, otherwise a plain Error carrying the same name.
 *
 * @param {string} [message='Operation aborted']
 * @returns {Error}
 */
export const createAbortReason = (message = 'Operation aborted') => {
    if (typeof DOMException === 'function') return new DOMException(message, 'AbortError');
    const error = new Error(message);
    error.name = 'AbortError';
    return error;
};

/**
 * Aborts a fetch controller unless it is gone or already aborted; safe to
 * call more than once.
 *
 * @param {{ abort: (reason?: unknown) => void, signal?: { aborted: boolean } } | null | undefined} controller
 * @param {string} [message]
 * @returns {void}
 */
export const abortSafely = (controller, message) => {
    if (!controller || controller.signal?.aborted) return;
    controller.abort(createAbortReason(message));
};

// WebView 的 fetch/ReadableStream 偶尔不会在 AbortSignal 触发后及时 settle，
// 因此超时必须同时打断底层任务并主动结束当前 await。
/**
 * Races a started operation against a timeout and (optionally) an abort
 * signal. `operation` is the already-running Promise, not a factory.
 *
 * @template T
 * @param {PromiseLike<T> | T} operation The already-started promise.
 * @param {number} timeoutMs Milliseconds before the race rejects.
 * @param {((error: Error) => void) | null | undefined} [onTimeout] Called with
 *   the timeout error before the race rejects.
 * @param {string} [timeoutMessage='Operation timed out']
 * @param {AbortSignal | null} [signal=null] Rejects early once aborted.
 * @returns {Promise<T>} The operation's own value; rejects with the timeout
 *   or abort error.
 */
export const raceWithTimeout = async (operation, timeoutMs, onTimeout, timeoutMessage = 'Operation timed out', signal = null) => {
    let timeoutId = null;
    let abortHandler = null;
    const timeout = /** @type {Promise<never>} */ (new Promise((_, reject) => {
        timeoutId = setTimeout(() => {
            const error = createAbortReason(timeoutMessage);
            try {
                onTimeout?.(error);
            } finally {
                reject(error);
            }
        }, timeoutMs);
    }));
    const aborted = /** @type {Promise<never>} */ (new Promise((_, reject) => {
        if (!signal) return;
        abortHandler = () => reject(signal.reason || createAbortReason());
        if (signal.aborted) abortHandler();
        else signal.addEventListener('abort', abortHandler, { once: true });
    }));
    try {
        return await Promise.race([Promise.resolve(operation), timeout, aborted]);
    } finally {
        if (timeoutId !== null) clearTimeout(timeoutId);
        if (abortHandler) signal?.removeEventListener('abort', abortHandler);
    }
};

/**
 * Maps a low-level fetch/timeout failure to a friendly message: the chat
 * watchdog's three timeout phases get dedicated copy pointing at the timeout
 * settings, network failures get a CORS-aware hint, and anything else is
 * returned unchanged so programming errors stay visible.
 *
 * @param {{ name?: unknown, message?: unknown } | null | undefined} error A thrown Error-ish (plain strings also arrive at runtime).
 * @param {string} [_url=''] Unused today; callers pass it for context.
 * @returns {string}
 */
export const friendlyNetworkErrorMessage = (error, _url = '') => {
    const message = String(error?.message || error || '');
    if (error?.name === 'AbortError' && /timed out/i.test(message)) {
        // 按聊天看门狗的三个阶段细分文案，并把“去哪里改超时”直接告诉用户，
        // 避免只看到一句笼统的“请求超时”却找不到调节入口。
        if (/first byte/i.test(message)) {
            return '连接超时：服务器长时间未响应，请检查网络或稍后重试（可在 设置 → API 连接与服务 → 聊天参数 中调整）';
        }
        if (/first token/i.test(message)) {
            return '模型响应超时：长时间未收到输出。推理型模型思考较久属正常现象，可在 设置 → API 连接与服务 → 聊天参数 中调大等待时间';
        }
        if (/stream idle/i.test(message)) {
            return '生成中断：输出长时间没有新内容，请重试或检查网络（流式空闲阈值可在 设置 → API 连接与服务 → 聊天参数 中调整）';
        }
        return '请求超时（长时间无响应），请检查网络或稍后重试';
    }
    // 2026-08-28: match network failures by message instead of error name.
    // Browsers report real fetch/CORS failures as TypeError("Failed to fetch"),
    // but TypeError also covers programming errors; mapping those to the CORS
    // hint hid the actual bug (e.g. "chatRequestGuard.create is not a function").
    if (/failed to fetch|network error|networkerror|networkrequestfailed|load failed/i.test(message)) {
        return '网络请求失败：可能是 CORS 限制、网络不可用或服务端无响应';
    }
    return message;
};
