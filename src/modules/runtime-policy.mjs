
    'use strict';

    const limits = Object.freeze({
        chatInitial: 20,
        chatBatch: 10,
        chatMaximum: 40,
        renderCache: 100,
        activeIframes: 3,
        streamFlushMs: 50,
        draftSaveMs: 2000,
        // 角色卡 iframe 自报高度的上限。卡片跨源之后高度由卡片自己 postMessage 上报，
        // 属于不可信输入：不封顶的话一张卡片就能把聊天流撑成几万像素。
        frameMaxHeight: 4000,
        // 卡片经 triggerSlash 注入的指令长度上限，同样是不可信输入。
        frameSlashMaxLength: 2000,
        // parseCot 已完成文本的 LRU 上限。生成中的前缀不进这里（见 utils.mjs 的
        // 单槽易失缓存），所以条目数约等于「渲染窗口内的消息数」量级，100 足够。
        parseCotCache: 100,
        // Swipe candidates per assistant message (FIFO beyond the cap): candidates are
        // persisted with chat history, so the cap bounds storage growth (design doc §D-5).
        swipeMaxCandidates: 5,
        // 聊天请求超时默认值（毫秒）。可在设置 → API 连接与服务 → 聊天参数 中覆盖，
        // 覆盖值经 resolveRequestTimeouts 封顶在 requestTimeoutMin/MaxSeconds 之间。
        requestTimeout: {
            firstByteMs: 60000,
            firstTokenMs: 60000,
            streamIdleMs: 120000,
            totalMs: 600000
        },
        requestTimeoutMinSeconds: 10,
        requestTimeoutMaxSeconds: 1800,
        // Interface material budget (2026-11-26). backdrop-filter surfaces are
        // expensive on phone GPUs: page head + tab bar + input dock + one overlay
        // + message action bar, with one slot to spare. Content layers stay at 0.
        // Refraction lenses (liquid glass only) are capped separately at 2 —
        // input dock + tab bar, nothing else.
        backdropSurfaces: 6,
        refractionLenses: 2
    });

    // Detected material tier ('glass' | 'acrylic' | 'solid'), written once by
    // glass-lens.mjs. Kept outside the frozen limits object because it is a
    // measurement rather than policy: diagnostics and the settings row read it.

    /**
     * Material tier ids the app distinguishes: 'glass' | 'acrylic' | 'solid'.
     *
     * @typedef {'glass'|'acrylic'|'solid'} MaterialTierId
     */

    /** @type {{ tier: MaterialTierId }} */
    const materialEffects = { tier: 'solid' };

    /**
     * Record the detected material tier. Unknown values fall back to 'solid'.
     *
     * @param {unknown} tier
     * @returns {MaterialTierId}
     */
    const setMaterialTier = (tier) => {
        materialEffects.tier = tier === 'glass' || tier === 'acrylic' ? tier : 'solid';
        return materialEffects.tier;
    };

    // 把 settings 里的秒为单位的超时配置解析为 guard 用的毫秒组。
    // 缺失/非法字段回退默认值，全部值 clamp 在 [min, max] 区间。
    /**
     * Per-phase chat request timeouts in milliseconds, already clamped into
     * the [requestTimeoutMinSeconds, requestTimeoutMaxSeconds] band.
     *
     * @typedef {Object} RequestTimeouts
     * @property {number} firstByteMs
     * @property {number} firstTokenMs
     * @property {number} streamIdleMs
     * @property {number} totalMs
     */

    /**
     * The chat-parameter settings resolveRequestTimeouts reads. Every field is
     * in seconds; a missing or non-finite value falls back to the default.
     *
     * @typedef {Object} RequestTimeoutSettings
     * @property {number} [requestFirstByteTimeout]
     * @property {number} [requestFirstTokenTimeout]
     * @property {number} [requestStreamIdleTimeout]
     * @property {number} [requestTotalTimeout]
     */

    /**
     * @param {unknown} value
     * @param {number} fallbackSeconds
     * @returns {number}
     */
    const clampTimeoutSeconds = (value, fallbackSeconds) => {
        const number = Number(value);
        if (!Number.isFinite(number)) return fallbackSeconds;
        return Math.min(
            limits.requestTimeoutMaxSeconds,
            Math.max(limits.requestTimeoutMinSeconds, Math.round(number))
        );
    };

    /**
     * @param {RequestTimeoutSettings} [settings]
     * @returns {RequestTimeouts}
     */
    const resolveRequestTimeouts = (settings = {}) => {
        const defaults = limits.requestTimeout;
        const firstByteSeconds = clampTimeoutSeconds(settings?.requestFirstByteTimeout, defaults.firstByteMs / 1000);
        const firstTokenSeconds = clampTimeoutSeconds(settings?.requestFirstTokenTimeout, defaults.firstTokenMs / 1000);
        const streamIdleSeconds = clampTimeoutSeconds(settings?.requestStreamIdleTimeout, defaults.streamIdleMs / 1000);
        const totalSeconds = clampTimeoutSeconds(settings?.requestTotalTimeout, defaults.totalMs / 1000);
        return {
            firstByteMs: firstByteSeconds * 1000,
            firstTokenMs: firstTokenSeconds * 1000,
            streamIdleMs: streamIdleSeconds * 1000,
            totalMs: totalSeconds * 1000
        };
    };

    /**
     * Small bounded map with least-recently-used eviction. Both reads and
     * writes move a key to the most-recently-used position.
     *
     * @template TKey
     * @template TValue
     */
    class LruCache {
        /**
         * @param {number} maximumSize
         */
        constructor(maximumSize) {
            this.maximumSize = Math.max(1, Number(maximumSize) || 1);
            /** @type {Map<TKey, TValue>} */
            this.values = new Map();
        }

        get size() { return this.values.size; }

        /**
         * @param {TKey} key
         * @returns {boolean}
         */
        has(key) { return this.values.has(key); }

        /**
         * @param {TKey} key
         * @returns {TValue|undefined}
         */
        get(key) {
            if (!this.values.has(key)) return undefined;
            const value = this.values.get(key);
            this.values.delete(key);
            this.values.set(key, value);
            return value;
        }

        /**
         * @param {TKey} key
         * @param {TValue} value
         * @returns {this}
         */
        set(key, value) {
            if (this.values.has(key)) this.values.delete(key);
            this.values.set(key, value);
            while (this.values.size > this.maximumSize) {
                this.values.delete(this.values.keys().next().value);
            }
            return this;
        }

        clear() { this.values.clear(); }
    }

    /**
     * Inclusive-exclusive window of messages to render, pinned to the end of
     * the history: the end never passes the newest message and the window is
     * never larger than limits.chatMaximum or the history itself.
     *
     * @typedef {Object} ChatWindow
     * @property {number} start
     * @property {number} end
     * @property {number} limit
     */

    /**
     * @param {unknown} total
     * @param {unknown} requestedStart
     * @param {unknown} requestedLimit
     * @returns {ChatWindow}
     */
    const getChatWindow = (total, requestedStart, requestedLimit) => {
        const safeTotal = Math.max(0, Math.trunc(Number(total) || 0));
        const safeLimit = Math.min(
            safeTotal,
            limits.chatMaximum,
            Math.max(0, Math.trunc(Number(requestedLimit) || 0))
        );
        const maximumStart = Math.max(0, safeTotal - safeLimit);
        const start = Math.min(maximumStart, Math.max(0, Math.trunc(Number(requestedStart) || 0)));
        return { start, end: Math.min(safeTotal, start + safeLimit), limit: safeLimit };
    };

    const RPHRuntimePolicy = { limits, materialEffects, setMaterialTier, LruCache, getChatWindow, resolveRequestTimeouts };


export { RPHRuntimePolicy, resolveRequestTimeouts };


