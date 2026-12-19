// active-tools-definitions — tool type constants, prompt copy and the normalizers for tool definitions. Moved verbatim out of app.mjs setup() (architecture slimming B1a); every export is pure over its inputs. Locks: tests/active-tools-definitions.test.mjs and tests/module-free-variables.test.mjs.

import { generateUUID } from './utils.mjs';

export const ACTIVE_TOOL_MEMORY_TYPE = 'memory_ledger';

export const ACTIVE_TOOL_KEYWORD_TYPE = 'keyword_dialogue';

export const ACTIVE_TOOL_WEB_TYPE = 'web_search';

export const ACTIVE_TOOL_MIN_RESULT_COUNT = 5;

export const ACTIVE_TOOL_DEFAULT_RESULT_COUNT = 5;

export const ACTIVE_TOOL_MAX_RESULT_COUNT = 10;

export const ACTIVE_TOOL_RESULT_COUNT_VERSION = 4;

export const ACTIVE_TOOL_AGGRESSIVENESS_FORCE = 'force';

export const ACTIVE_TOOL_AGGRESSIVENESS_ACTIVE = 'active';

export const ACTIVE_TOOL_AGGRESSIVENESS_ADAPTIVE = 'adaptive';

export const ACTIVE_TOOL_AGGRESSIVENESS_VERSION = 2;

export const ACTIVE_TOOL_AGGRESSIVENESS_OPTIONS = Object.freeze([
    { value: ACTIVE_TOOL_AGGRESSIVENESS_FORCE, label: '强制' },
    { value: ACTIVE_TOOL_AGGRESSIVENESS_ACTIVE, label: '积极' },
    { value: ACTIVE_TOOL_AGGRESSIVENESS_ADAPTIVE, label: '自适应' }
]);

export const ACTIVE_TOOL_REMINDERS = Object.freeze({
    [ACTIVE_TOOL_AGGRESSIVENESS_FORCE]: '正式回复前必须先调用至少 1 个最相关工具；没有 <active_tool_results> 前不要直接输出正文。',
    [ACTIVE_TOOL_AGGRESSIVENESS_ACTIVE]: '积极补全不确定信息；人设、剧情、记忆、事实、前文细节或用户暗指内容不明确时先调用工具，上下文完全足够时可直接回复。',
    [ACTIVE_TOOL_AGGRESSIVENESS_ADAPTIVE]: '上下文足够时直接回复；信息不完整、可能遗忘，或工具结果明显能提升准确性时再调用工具。'
});

/**
 * Only one of the three option values is kept; every other input (including
 * an empty or missing one) answers the adaptive level.
 *
 * @param {string} [value]
 * @returns {string}
 */
export const normalizeActiveToolAggressiveness = (value) => (
    ACTIVE_TOOL_AGGRESSIVENESS_OPTIONS.some(option => option.value === value)
        ? value
        : ACTIVE_TOOL_AGGRESSIVENESS_ADAPTIVE
);

export const ACTIVE_TOOL_DEFAULT_DESCRIPTION = '当需要长期记忆、旧剧情、历史设定、过往关系、人物状态、物品来历或用户暗指内容时，单独输出 <tool_memory_add:检索内容> 或 <tool_memory_cover:检索内容>。记忆目录（<memory_toc>）每行是一个历史批次区间；检索内容可以直接写目录里的轮次区间（如 第12–23轮）、条目编号，或具体关键词。每行一个标签，单次回复最多 5 个工具标签，不写说明或 COT；多个独立信息点拆开查，优先最关键的信息点。没有当前上下文或检索结果支持的设定、关系、状态和事件不要编造。本轮第一次检索一律用 add；看到工具结果后，若是补充不同证据且旧结果有用就 add；若旧结果偏题、太宽、重复、方向错误、噪声过多，或更具体检索能替代旧结果，应优先用 cover 清理上下文冗余，把注意力集中在更准确的记忆上。结果足够就继续正文，不够就换更具体的问题继续查。';

export const ACTIVE_TOOL_DEFAULT_DISPLAY_DESCRIPTION = '让角色在上下文信息不够明确时，按记忆目录的轮次区间、条目编号或关键词取回记忆账本条目全文，适合找旧剧情、历史设定、人物关系、物品来历和用户暗指过的内容。';

export const ACTIVE_TOOL_GREP_DEFAULT_DESCRIPTION = '当需要精准抓取当前对话历史里的原文内容时，单独输出 <tool_grep_add:关键词> 或 <tool_grep_cover:关键词>。关键词要尽量写原文可能出现的词，适合找台词、名称、物品、地点、设定词、前文原句或具体细节。多个独立信息点必须拆开，每行一个标签，单次回复最多 5 个工具标签，不写说明或 COT。本轮第一次关键词检索一律用 add；看到结果后，若旧结果有用且需要保留就 add；若旧关键词结果偏题、太宽、重复、噪声过多，或更准确关键词能替代旧结果，应优先用 cover 清理冗余原文片段，避免旧结果分散注意力。';

export const ACTIVE_TOOL_GREP_DEFAULT_DISPLAY_DESCRIPTION = '按关键词精准抓取当前对话历史里的原文片段，适合找台词、名称、物品、地点和具体前文。';

export const ACTIVE_TOOL_WEB_DEFAULT_DESCRIPTION = '当本地上下文、角色记忆、关键词检索都不足以确认作品设定、同人资料、冷门角色、现实最新信息或网页资料时，单独输出 <tool_web_add:联网搜索内容或网页链接> 或 <tool_web_cover:联网搜索内容或网页链接>。先用具体关键词搜索，再按需读取真实 URL；查询优先包含作品名、角色名、设定名、站点、语言关键词或别名。多个独立信息点必须拆开，单次回复最多 5 个工具标签。本轮第一次联网搜索或首次读取 URL 一律用 add；看到结果后，若旧结果有用且需要保留就 add；若搜索结果偏题、太宽、重复、来源噪声多，或新搜索/网页读取能替代旧结果，应优先用 cover 清理上下文冗余，避免无关网页摘要干扰判断。';

export const ACTIVE_TOOL_WEB_DEFAULT_DISPLAY_DESCRIPTION = '通过 Tavily 联网搜索补充外部资料，也能进入链接读取网页详情，适合同人设定、作品百科、冷门角色和最新信息。';

export const ACTIVE_TOOL_TAVILY_ENDPOINT = 'https://api.tavily.com/search';

export const ACTIVE_TOOL_TAVILY_EXTRACT_ENDPOINT = 'https://api.tavily.com/extract';

export const ACTIVE_TOOL_TAVILY_SEARCH_DEPTH = 'advanced';

export const ACTIVE_TOOL_TAVILY_EXTRACT_MAX_URLS = ACTIVE_TOOL_DEFAULT_RESULT_COUNT;

/**
 * A tool definition as stored and as normalizeActiveTool returns it. The id,
 * type and callName decide how the pipeline dispatches the call; the two
 * optional fields only exist on the web tool and on plugin tools.
 *
 * @typedef {Object} ActiveTool
 * @property {string} id
 * @property {string} name
 * @property {boolean} enabled
 * @property {string} type
 * @property {string} callName
 * @property {number} resultCount
 * @property {number} resultCountVersion
 * @property {string} description
 * @property {string} displayDescription
 * @property {string} [tavilyApiKey]
 * @property {string} [pluginId]
 */

/**
 * A tool definition read from storage, where every field is optional and of
 * an unknown shape until it has been normalized.
 *
 * @typedef {Record<string, any>} RawActiveTool
 */

/**
 * A parsed tool call as the scanner (active-tools-scan.mjs) hands it to the UI
 * model and the pipeline: which tool, which of its two tags, and what was
 * written after the colon. The UI helpers (active-tools-format.mjs,
 * active-tools-ui.mjs) only need part of the tool, so the field is typed as
 * the subset they read; the scanner always passes a full ActiveTool. The two
 * offsets match ActiveToolCallLike in utils.mjs, so a parsed call can go
 * straight to the text stripping helpers.
 *
 * @typedef {Object} ActiveToolCallInput
 * @property {{ id?: string, type?: string, resultCount?: number, name?: string, callName?: string }} [tool]
 * @property {string} [callLabel] The add or cover tag name that was matched.
 * @property {string} [mode] 'add' or 'cover'.
 * @property {string} [query]
 * @property {string} [raw] The tag with its reason prefix, as removed from the text.
 * @property {string} [toolRaw]
 * @property {string} [reason]
 * @property {number | null} index Offset of the call in the original text.
 * @property {number | null} mainIndex Offset of the call in the text without its reason prefix.
 * @property {boolean} [pending] Only set on the call found by findPendingActiveToolCallInText.
 */

/**
 * @returns {ActiveTool}
 */
export const createDefaultActiveTool = () => ({
    id: 'tool_memory',
    name: '记忆账本主动检索',
    enabled: false,
    type: ACTIVE_TOOL_MEMORY_TYPE,
    callName: 'tool_memory',
    resultCount: ACTIVE_TOOL_DEFAULT_RESULT_COUNT,
    resultCountVersion: ACTIVE_TOOL_RESULT_COUNT_VERSION,
    description: ACTIVE_TOOL_DEFAULT_DESCRIPTION,
    displayDescription: ACTIVE_TOOL_DEFAULT_DISPLAY_DESCRIPTION
});

/**
 * @returns {ActiveTool}
 */
export const createDefaultGrepTool = () => ({
    id: 'tool_grep',
    name: '关键词检索',
    enabled: false,
    type: ACTIVE_TOOL_KEYWORD_TYPE,
    callName: 'tool_grep',
    resultCount: ACTIVE_TOOL_DEFAULT_RESULT_COUNT,
    resultCountVersion: ACTIVE_TOOL_RESULT_COUNT_VERSION,
    description: ACTIVE_TOOL_GREP_DEFAULT_DESCRIPTION,
    displayDescription: ACTIVE_TOOL_GREP_DEFAULT_DISPLAY_DESCRIPTION
});

/**
 * @returns {ActiveTool}
 */
export const createDefaultWebTool = () => ({
    id: 'tool_web',
    name: 'Tavily 联网搜索',
    enabled: false,
    type: ACTIVE_TOOL_WEB_TYPE,
    callName: 'tool_web',
    resultCount: ACTIVE_TOOL_DEFAULT_RESULT_COUNT,
    resultCountVersion: ACTIVE_TOOL_RESULT_COUNT_VERSION,
    description: ACTIVE_TOOL_WEB_DEFAULT_DESCRIPTION,
    displayDescription: ACTIVE_TOOL_WEB_DEFAULT_DISPLAY_DESCRIPTION,
    tavilyApiKey: ''
});

/**
 * Fresh objects on every call, so a caller may edit the list freely.
 *
 * @returns {ActiveTool[]}
 */
export const getDefaultActiveToolDefinitions = () => [
    createDefaultActiveTool(),
    createDefaultGrepTool(),
    createDefaultWebTool(),
];

/**
 * Reads the name out of a whole tag (`<tool_memory_add:...>`) or of a bare
 * name; an empty result answers the memory tool's base name.
 *
 * @param {unknown} value
 * @returns {string}
 */
export const normalizeActiveToolCallName = (value) => {
    const raw = String(value || '').trim();
    const matched = raw.match(/^<\s*([^:\s>]+)\s*:/);
    const source = matched ? matched[1] : raw;
    return source
        .replace(/[<>：:]/g, '')
        .replace(/\s+/g, '_')
        .trim() || 'tool_memory';
};

/**
 * Same as normalizeActiveToolCallName, then without the trailing `_add` /
 * `_cover` mode suffix.
 *
 * @param {unknown} value
 * @returns {string}
 */
export const normalizeActiveToolBaseCallName = (value) => normalizeActiveToolCallName(value)
    .replace(/_(?:add|cover)$/i, '');

/**
 * The count bounds are the same for every tool type today; the argument is
 * kept so a per-type bound can be added without touching the call sites.
 *
 * @param {{ type?: string }} [_options]
 * @returns {number}
 */
export const getActiveToolResultCountMin = (_options) => ACTIVE_TOOL_MIN_RESULT_COUNT;

/**
 * @param {{ type?: string }} [_options]
 * @returns {number}
 */
export const getActiveToolResultCountMax = (_options) => ACTIVE_TOOL_MAX_RESULT_COUNT;

/**
 * @param {RawActiveTool} [tool]
 * @returns {ActiveTool | null}
 */
export const normalizeActiveTool = (tool = {}) => {
    // Anything that is not a tool object is dropped by the callers' filter
    // instead of taking the whole stored list down with a TypeError.
    if (!tool || typeof tool !== 'object') return null;
    const resultCount = Number(tool.resultCount);
    const rawCallName = normalizeActiveToolBaseCallName(tool.callName || tool.callPattern || 'tool_memory');
    const removedWorldToolNames = [
        'tool_world',
        'tool_world_add',
        'tool_world_cover',
        'tool_world_list',
        'tool_world_read',
        'tool_world_edit'
    ];
    const isRemovedWorldTool = removedWorldToolNames.includes(rawCallName)
        || ['world_info', 'world_info_list', 'world_info_read', 'world_info_edit'].includes(tool.type)
        || removedWorldToolNames.includes(tool.id);
    if (isRemovedWorldTool) {
        return null;
    }
    // A plugin tool is dispatched, toggled and told apart from host tools by
    // its plugin id; it never takes the legacy-web shortcuts below.
    const isPluginTool = tool.type === 'plugin' && !!tool.pluginId;
    const isLegacyWebTool = !isPluginTool && (rawCallName === 'tool_web'
        || ['web_search', 'tavily', 'tavily_search'].includes(tool.type)
        || ['tool_web', 'tool_web_add', 'tool_web_cover'].includes(tool.id)
        || /tavily|联网搜索/i.test(String(tool.name || '')));
    const callName = isLegacyWebTool ? 'tool_web' : rawCallName;
    // The id decides first. Matched in one pass, the memory definition won
    // through the call-name fallback before a stored default tool's own id
    // was reached (an id-only grep entry came back as the memory tool).
    const definitions = getDefaultActiveToolDefinitions();
    const defaultTool = definitions.find(item => item.id === (isLegacyWebTool ? 'tool_web' : tool.id))
        || definitions.find(item => item.callName === callName);
    const fallback = defaultTool || createDefaultActiveTool();
    const normalizedCallName = defaultTool ? defaultTool.callName : callName;
    const resultCountVersion = Number(tool.resultCountVersion) || 1;
    const isDefaultTool = !!defaultTool;
    const normalizedType = isDefaultTool ? fallback.type : (tool.type || fallback.type || ACTIVE_TOOL_MEMORY_TYPE);
    const description = isDefaultTool
        ? fallback.description
        : String(tool.description || fallback.description).trim();
    const countMin = getActiveToolResultCountMin({ type: normalizedType });
    const countMax = getActiveToolResultCountMax({ type: normalizedType });
    let normalizedResultCount = Number.isFinite(resultCount)
        ? Math.max(countMin, Math.min(countMax, Math.round(resultCount)))
        : (fallback.resultCount || ACTIVE_TOOL_DEFAULT_RESULT_COUNT);
    if (resultCountVersion < ACTIVE_TOOL_RESULT_COUNT_VERSION
        && isDefaultTool
        && normalizedCallName === fallback.callName
        && normalizedType !== ACTIVE_TOOL_WEB_TYPE
        && (!Number.isFinite(resultCount) || Math.round(resultCount) <= ACTIVE_TOOL_MIN_RESULT_COUNT || Math.round(resultCount) === 10)) {
        normalizedResultCount = ACTIVE_TOOL_DEFAULT_RESULT_COUNT;
    }
    /** @type {ActiveTool} */
    const normalized = {
        id: isDefaultTool ? fallback.id : (tool.id || generateUUID()),
        name: isDefaultTool ? fallback.name : (String(tool.name || fallback.name).trim() || fallback.name),
        enabled: tool.enabled !== false,
        type: normalizedType,
        callName: normalizedCallName,
        resultCount: normalizedResultCount,
        resultCountVersion: ACTIVE_TOOL_RESULT_COUNT_VERSION,
        description: description || fallback.description,
        displayDescription: isDefaultTool
            ? fallback.displayDescription
            : (String(tool.displayDescription || fallback.displayDescription).trim() || fallback.displayDescription)
    };
    if (normalizedType === ACTIVE_TOOL_WEB_TYPE) {
        normalized.tavilyApiKey = String(tool.tavilyApiKey || tool.apiKey || fallback.tavilyApiKey || '').trim();
    }
    if (isPluginTool) normalized.pluginId = String(tool.pluginId);
    return normalized;
};

/**
 * Stored tools are checked before normalization too, so every field is
 * optional and the whole tool may be missing.
 *
 * @param {?{ type?: string, callName?: string }} [tool]
 * @returns {boolean}
 */
export const isMemoryActiveTool = (tool) => tool?.type === ACTIVE_TOOL_MEMORY_TYPE
    || tool?.type === 'vector_memory'
    || normalizeActiveToolBaseCallName(tool?.callName) === 'tool_memory';

/**
 * @param {?{ type?: string, callName?: string }} [tool]
 * @returns {boolean}
 */
export const isKeywordActiveTool = (tool) => tool?.type === ACTIVE_TOOL_KEYWORD_TYPE
    || normalizeActiveToolBaseCallName(tool?.callName) === 'tool_grep';

/**
 * @param {?{ type?: string, callName?: string, id?: string, name?: string }} [tool]
 * @returns {boolean}
 */
export const isWebActiveTool = (tool) => tool?.type === ACTIVE_TOOL_WEB_TYPE
    || normalizeActiveToolBaseCallName(tool?.callName) === 'tool_web'
    || ['tool_web', 'tool_web_add', 'tool_web_cover'].includes(tool?.id)
    || /tavily|联网搜索/i.test(String(tool?.name || ''));

/**
 * @param {?{ type?: string, pluginId?: string }} [tool]
 * @returns {boolean}
 */
export const isPluginActiveTool = (tool) => tool?.type === 'plugin' && !!tool?.pluginId;

/**
 * @param {?{ displayDescription?: string }} [tool]
 * @returns {string}
 */
export const getActiveToolDisplayDescription = (tool) => tool?.displayDescription || '暂无说明';

/**
 * The add and cover tag names for a tool, both built on its base call name.
 *
 * @param {?{ callName?: string }} [tool]
 * @returns {{ add: string, cover: string }}
 */
export const getActiveToolCallLabels = (tool) => {
    const baseCallName = normalizeActiveToolBaseCallName(tool?.callName || 'tool_memory');
    return {
        add: `${baseCallName}_add`,
        cover: `${baseCallName}_cover`
    };
};
