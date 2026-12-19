// active-tools-format — result-context formatting and tool-call metadata (display names, mode text, status, reasoning, UI group key). Moved verbatim out of app.mjs setup() (architecture slimming B1a); every export is pure over its inputs. Locks: tests/active-tools-format.test.mjs and tests/module-free-variables.test.mjs.

import {
    ACTIVE_TOOL_KEYWORD_TYPE,
    ACTIVE_TOOL_MEMORY_TYPE,
    ACTIVE_TOOL_TAVILY_EXTRACT_MAX_URLS,
    ACTIVE_TOOL_WEB_TYPE,
    createDefaultActiveTool,
    getActiveToolCallLabels,
    isKeywordActiveTool,
    isPluginActiveTool,
    isWebActiveTool,
    normalizeActiveToolBaseCallName
} from './active-tools-definitions.mjs';
import { trimMemoryText } from './memory-utils.mjs';
import { cleanActiveToolCallReason, escapeXmlAttribute, escapeXmlText, indentXmlText, normalizeTavilyExtractUrl } from './utils.mjs';

export const extractWebUrlsFromToolQuery = (query) => {
    const matches = String(query || '').match(/https?:\/\/[^\s<>"'，。；、）)\]]+|www\.[^\s<>"'，。；、）)\]]+/gi) || [];
    const urls = matches
        .map(normalizeTavilyExtractUrl)
        .filter(Boolean);
    return [...new Set(urls)].slice(0, ACTIVE_TOOL_TAVILY_EXTRACT_MAX_URLS);
};

export const formatActiveToolNoticeContext = (tool, query, mode = 'add', status = 'empty', message = '') => {
    const title = escapeXmlAttribute(tool?.name || '工具');
    const modeValue = mode === 'cover' ? 'cover' : 'add';
    const labels = getActiveToolCallLabels(tool || createDefaultActiveTool());
    const callName = escapeXmlAttribute(modeValue === 'cover' ? labels.cover : labels.add);
    const cleanQuery = trimMemoryText(query, 800);
    const statusValue = escapeXmlAttribute(status || 'notice');
    const messageText = escapeXmlText(message || '工具没有返回可用内容。');
    const bodyTag = status === 'error' ? 'error' : 'description';
    return [
        `<active_tool_result name="${title}" call="${callName}" mode="${modeValue}" query="${escapeXmlAttribute(cleanQuery)}" status="${statusValue}">`,
        `  <${bodyTag}>`,
        indentXmlText(messageText, 4),
        `  </${bodyTag}>`,
        '</active_tool_result>'
    ].join('\n');
};

export const normalizeActiveToolResultContext = (resultContext, tool, query, mode = 'add') => {
    const text = String(resultContext || '').trim();
    // Every element the formatter below can emit as the body of a block.
    // memory_fragment is kept for contexts written by older builds.
    const hasResultBody = /<(?:description|error|memory_fragment|memory_entry|semantic_fragment|dialogue_fragment|web_source|web_page|failed_page)\b/i.test(text);
    if (!text || text === '</active_tool_result>' || !text.includes('<active_tool_result') || !hasResultBody) {
        return formatActiveToolNoticeContext(
            tool,
            query,
            mode,
            'empty',
            '工具调用已经完成，但没有返回可用内容。请先判断当前上下文是否足够；如果仍不够，请换更具体的检索内容继续调用工具。'
        );
    }
    return text;
};

// What to print for a thrown value that has no message: an Error without one
// falls through to the generic wording, a plain object is shown as JSON.
const describeThrownValue = (err) => {
    if (err == null) return '';
    if (typeof err !== 'object') return String(err || '');
    if (err instanceof Error) return '';
    try {
        const json = JSON.stringify(err);
        return json && json !== '{}' ? json : '';
    } catch {
        return '';
    }
};

export const formatActiveToolErrorContext = (tool, query, err, mode = 'add') => {
    const message = err?.message
        || describeThrownValue(err)
        || '工具调用失败';
    return formatActiveToolNoticeContext(
        tool,
        query,
        mode,
        'error',
        `工具调用出错：${message}\n这不是用户要求的最终答案。请不要停止生成；先基于当前上下文和已有工具结果继续回答。若信息仍不足，可以换更具体的检索内容再次调用工具。`
    );
};

/**
 * @param {any[]} items
 * @param {string} tagName
 * @param {(item: any) => string[]} [getExtraAttributes]
 * @returns {string}
 */
export const formatWebResultItems = (items, tagName, getExtraAttributes = () => []) => items.map(item => {
    const attributes = [
        `index="${escapeXmlAttribute(item.index || '')}"`,
        `title="${escapeXmlAttribute(item.title || '')}"`,
        `url="${escapeXmlAttribute(item.url || '')}"`,
        ...getExtraAttributes(item)
    ];
    const contentText = indentXmlText(escapeXmlText(item.content || ''), 4);
    return [
        `  <${tagName} ${attributes.join(' ')}>`,
        contentText ? `    <content>\n${contentText}\n    </content>` : '',
        `  </${tagName}>`
    ].filter(Boolean).join('\n');
}).join('\n\n');

/**
 * The web tool hands back its result list with extra members hung on the
 * same array (response time, mode, the pages Extract could not read).
 *
 * @typedef {any[] & { tavilyResponseTime?: number, tavilyMode?: string, tavilyFailedResults?: any[] }} WebToolResults
 */

/**
 * @param {any} tool
 * @param {string} query
 * @param {WebToolResults} results
 * @param {string} [mode]
 * @returns {string}
 */
export const formatActiveToolResultContext = (tool, query, results, mode = 'add') => {
    const title = escapeXmlAttribute(tool?.name || '工具');
    const modeValue = mode === 'cover' ? 'cover' : 'add';
    const labels = getActiveToolCallLabels(tool);
    const callName = escapeXmlAttribute(modeValue === 'cover' ? labels.cover : labels.add);
    const cleanQuery = trimMemoryText(query, 800);
    const modeDescription = modeValue === 'cover'
        ? '本次调用模式为覆盖：系统会用本次结果替换本轮此前已检索的工具结果。'
        : '本次调用模式为追加：系统会把本次结果追加到本轮此前已检索的工具结果后。';
    if (isWebActiveTool(tool)) {
        const responseTime = results?.tavilyResponseTime
            ? ` response_time="${escapeXmlAttribute(results.tavilyResponseTime)}"`
            : '';
        const webMode = results?.tavilyMode === 'extract' ? 'extract' : 'search';

        if (!Array.isArray(results) || results.length === 0) {
            const emptyDescription = webMode === 'extract'
                ? `本次网页读取没有检索成功，没有抽取到可用正文，也没有提供可作为答案依据的新证据。${modeDescription}本段内容已插入最后一条用户消息结尾。请先判断当前搜索摘要和上下文是否已经足够；如果仍不够，请换另一个更可靠的来源链接或重新搜索，不要编造网页正文没有支持的信息。`
                : `本次联网搜索没有检索成功，没有找到可用网页结果，也没有提供可作为答案依据的新证据。${modeDescription}本段内容已插入最后一条用户消息结尾。请先判断当前上下文是否已经足够；如果仍不够，请换更具体的作品名、角色名、站点名、别名或语言关键词再次调用，不要编造搜索结果没有支持的信息。`;
            return [
                `<active_tool_result name="${title}" call="${callName}" mode="${modeValue}" query="${escapeXmlAttribute(cleanQuery)}" status="empty" web_mode="${webMode}"${responseTime}>`,
                `  <description>${emptyDescription}</description>`,
                '</active_tool_result>'
            ].join('\n');
        }

        if (webMode === 'extract') {
            const formattedPages = formatWebResultItems(results, 'web_page');

            const failedPages = (Array.isArray(results.tavilyFailedResults) ? results.tavilyFailedResults : [])
                .filter(item => item.url || item.error)
                .map(item => `  <failed_page url="${escapeXmlAttribute(item.url || '')}" error="${escapeXmlAttribute(item.error || '网页读取失败')}"></failed_page>`)
                .join('\n');

            return [
                `<active_tool_result name="${title}" call="${callName}" mode="${modeValue}" query="${escapeXmlAttribute(cleanQuery)}" web_mode="extract"${responseTime}>`,
                `  <description>以下是系统进入网页链接后通过 Tavily Extract 读取到的网页正文。${modeDescription}本段内容由系统插入最后一条用户消息结尾。请优先依据网页正文继续回答；不要把正文没有支持的内容说成事实。如果正文仍不足以确认，请回到搜索结果选择另一个可靠来源链接，或换更具体的关键词继续搜索。</description>`,
                formattedPages,
                failedPages,
                '</active_tool_result>'
            ].filter(Boolean).join('\n');
        }

        const formattedResults = formatWebResultItems(results, 'web_source', item => [
            Number.isFinite(item.score) ? `score="${escapeXmlAttribute(item.score.toFixed(4))}"` : '',
            item.publishedDate ? `published_date="${escapeXmlAttribute(item.publishedDate)}"` : ''
        ].filter(Boolean));

        return [
            `<active_tool_result name="${title}" call="${callName}" mode="${modeValue}" query="${escapeXmlAttribute(cleanQuery)}" web_mode="search"${responseTime}>`,
            `  <description>以下是系统通过 Tavily 联网搜索得到的网页资料。${modeDescription}本段内容由系统插入最后一条用户消息结尾。请优先依据这些标题、链接和摘要继续回答；不要把搜索结果没有支持的内容说成事实。如果摘要仍不足以明确回答，请从结果中选择一个或多个最相关的真实 URL，追加调用 <${callName}:该URL> 进入网页读取正文，或换更具体的关键词继续搜索。可以多行调用多个 URL，系统会按顺序追加结果。</description>`,
            formattedResults,
            '</active_tool_result>'
        ].filter(Boolean).join('\n');
    }
    if (isKeywordActiveTool(tool)) {
        if (!Array.isArray(results) || results.length === 0) {
            return [
                `<active_tool_result name="${title}" call="${callName}" mode="${modeValue}" query="${escapeXmlAttribute(cleanQuery)}" status="empty">`,
                `  <description>本次关键词检索没有检索成功，没有找到包含该关键词的对话片段，也没有提供可作为答案依据的新证据。${modeDescription}本段内容已插入最后一条用户消息结尾。请换更贴近原文的关键词再次调用，不要编造未出现过的对话内容。</description>`,
                '</active_tool_result>'
            ].join('\n');
        }

        const formattedResults = results.map(item => {
            const turnValue = escapeXmlAttribute(item.turn || '?');
            const roleValue = escapeXmlAttribute(item.role || 'unknown');
            const speakerValue = escapeXmlAttribute(item.speaker || '');
            const matchedValue = escapeXmlAttribute((item.matchedTerms || []).join(', '));
            const fragmentText = indentXmlText(escapeXmlText(item.dialogueText || ''), 4);
            return [
                `  <dialogue_fragment turn="${turnValue}" role="${roleValue}" speaker="${speakerValue}" matched="${matchedValue}">`,
                fragmentText,
                '  </dialogue_fragment>'
            ].join('\n');
        }).join('\n\n');

        return [
            `<active_tool_result name="${title}" call="${callName}" mode="${modeValue}" query="${escapeXmlAttribute(cleanQuery)}">`,
            `  <description>以下是系统根据关键词从当前对话历史中精确抓取到的原文片段。${modeDescription}本段内容由系统插入最后一条用户消息结尾。请优先依据这些原文片段继续回答，不要把没有出现过的内容说成事实；如果仍不足以明确回答，请换更贴近原文的关键词继续调用工具。</description>`,
            formattedResults,
            '</active_tool_result>'
        ].join('\n');
    }
    if (isPluginActiveTool(tool)) {
        if (!Array.isArray(results) || results.length === 0) {
            return [
                `<active_tool_result name="${title}" call="${callName}" mode="${modeValue}" query="${escapeXmlAttribute(cleanQuery)}" status="empty">`,
                `  <description>本次语义检索没有找到与问题意思相近的对话片段。${modeDescription}本段内容已插入最后一条用户消息结尾。请换一种表述、用更接近原文的说法重新提问，或改用关键词工具精确查找；不要编造未出现过的对话内容。</description>`,
                '</active_tool_result>'
            ].join('\n');
        }

        const formattedResults = results.map(item => {
            const turnValue = escapeXmlAttribute(item.turn || '?');
            const roleValue = escapeXmlAttribute(item.role || 'unknown');
            const speakerValue = escapeXmlAttribute(item.speaker || '');
            const scoreValue = Number.isFinite(item.score) ? ` score="${item.score.toFixed(4)}"` : '';
            const fragmentText = indentXmlText(escapeXmlText(item.dialogueText || ''), 4);
            return [
                `  <semantic_fragment turn="${turnValue}" role="${roleValue}" speaker="${speakerValue}"${scoreValue}>`,
                fragmentText,
                '  </semantic_fragment>'
            ].join('\n');
        }).join('\n\n');

        return [
            `<active_tool_result name="${title}" call="${callName}" mode="${modeValue}" query="${escapeXmlAttribute(cleanQuery)}">`,
            `  <description>以下是系统按语义相似度从当前对话历史中找到的原文片段（按相关度降序）。${modeDescription}本段内容由系统插入最后一条用户消息结尾。请优先依据这些片段继续回答，不要把没有出现过的内容说成事实；如果结果偏题，请换更具体、更接近原文表述的问法重新调用，或改用关键词工具精确定位。</description>`,
            formattedResults,
            '</active_tool_result>'
        ].join('\n');
    }
    if (!Array.isArray(results) || results.length === 0) {
        return [
            `<active_tool_result name="${title}" call="${callName}" mode="${modeValue}" query="${escapeXmlAttribute(cleanQuery)}" status="empty">`,
            `  <description>本次记忆账本检索没有命中，没有取回可用条目，也没有提供可作为答案依据的新证据。${modeDescription}本段内容已插入最后一条用户消息结尾。请先判断当前上下文和记忆目录是否已经足够；如果仍不够，请用目录里的轮次区间（如 第12–23轮）或更具体的关键词再次调用，不要重复完全相同的查询。</description>`,
            '</active_tool_result>'
        ].join('\n');
    }

    const formattedResults = results.map(entry => {
        const fromTurn = Number(entry.fromTurn) || 0;
        const toTurn = Number(entry.toTurn) || 0;
        // A from turn without a to turn labels the one turn it names.
        const turns = fromTurn
            ? (toTurn && toTurn !== fromTurn ? `第 ${fromTurn}–${toTurn} 轮` : `第 ${fromTurn} 轮`)
            : '历史';
        const entryText = indentXmlText(escapeXmlText(entry.text || ''), 4);
        const refAttr = Number(entry.ref) > 0 ? ` ref="M${Number(entry.ref)}"` : '';
        return [
            `  <memory_entry entry_id="${escapeXmlAttribute(entry.entryId || '')}"${refAttr} turns="${escapeXmlAttribute(turns)}" level="${Number(entry.level) || 0}">`,
            entryText,
            '  </memory_entry>'
        ].join('\n');
    }).join('\n\n');

    return [
        `<active_tool_result name="${title}" call="${callName}" mode="${modeValue}" query="${escapeXmlAttribute(cleanQuery)}">`,
        `  <description>以下是系统按轮次区间、条目编号或关键词从记忆账本里取回的批次条目全文。${modeDescription}本段内容由系统插入最后一条用户消息结尾。请优先依据这些条目继续回答，不要把条目没有写到的内容说成事实；如果仍不足以明确回答，请换目录里的其它轮次区间或更具体的关键词继续调用工具。</description>`,
        formattedResults,
        '</active_tool_result>'
    ].join('\n');
};

export const getActiveToolCallReasonMeta = (content, callIndex) => {
    const beforeCall = String(content || '').slice(0, Math.max(0, callIndex));
    // The lazy group still starts at the FIRST opener in the text, so with two
    // reasoned calls in one scan the second reason swallowed the first call.
    // The group may not cross a later opener: the match then starts at the
    // reason that was written for this call.
    const match = beforeCall.match(/<\s*reason\s*[:：]\s*((?:(?!<\s*reason)[\s\S])*?)(?:>\s*|<\/\s*reason\s*>?\s*)$/i)
        || beforeCall.match(/<\s*reason\s*>\s*((?:(?!<\s*reason)[\s\S])*?)<\/\s*reason\s*>\s*$/i);
    const reason = cleanActiveToolCallReason(match?.[1]);
    if (!match || !reason) return { reason: '', rawPrefix: '', mainIndex: callIndex };
    return {
        reason,
        rawPrefix: match[0],
        mainIndex: callIndex - match[0].length
    };
};

export const buildActiveToolCallMeta = (originalContent, mainContent, toolRaw, callIndex) => {
    const reasonMeta = getActiveToolCallReasonMeta(mainContent, callIndex);
    const raw = `${reasonMeta.rawPrefix}${toolRaw}`;
    const originalIndex = originalContent.indexOf(raw, Math.max(0, reasonMeta.mainIndex));
    const toolIndex = originalContent.indexOf(toolRaw, callIndex);
    return {
        reason: reasonMeta.reason,
        raw: originalIndex >= 0 ? raw : toolRaw,
        toolRaw,
        index: originalIndex >= 0 ? originalIndex : (toolIndex >= 0 ? toolIndex : callIndex),
        mainIndex: reasonMeta.mainIndex
    };
};

export const getActiveToolDetectionText = (message) => [
    String(message?.content || ''),
    String(message?._activeToolPendingText || '')
].filter(Boolean).join('\n');

export const getPendingToolCallQueryPreview = (toolCall) => {
    const query = String(toolCall?.query || '').trim();
    if (!query) return '正在接收工具参数...';
    return trimMemoryText(query, 160);
};

export const getActiveToolUiGroupKey = (toolCall) => {
    const baseCallName = normalizeActiveToolBaseCallName(
        toolCall?.baseCallName
        || toolCall?.callName
        || ''
    );
    if (toolCall?.toolType === ACTIVE_TOOL_KEYWORD_TYPE || baseCallName === 'tool_grep') {
        return ACTIVE_TOOL_KEYWORD_TYPE;
    }
    if (toolCall?.toolType === ACTIVE_TOOL_WEB_TYPE || baseCallName === 'tool_web') {
        return ACTIVE_TOOL_WEB_TYPE;
    }
    if (toolCall?.toolType === ACTIVE_TOOL_MEMORY_TYPE || baseCallName === 'tool_memory') {
        return ACTIVE_TOOL_MEMORY_TYPE;
    }
    return baseCallName || toolCall?.toolId || ACTIVE_TOOL_MEMORY_TYPE;
};

export const getToolCallDisplayName = (toolCall) => {
    const groupKey = getActiveToolUiGroupKey(toolCall);
    if (groupKey === ACTIVE_TOOL_KEYWORD_TYPE) return '关键词检索';
    if (groupKey === ACTIVE_TOOL_WEB_TYPE) return 'Tavily 联网搜索';
    if (groupKey === ACTIVE_TOOL_MEMORY_TYPE) return '记忆账本主动检索';
    return toolCall?.name || '记忆账本主动检索';
};

export const getToolCallModeText = (toolCall) => {
    const groupKey = getActiveToolUiGroupKey(toolCall);
    const mode = toolCall?.mode === 'cover' ? 'cover' : 'add';
    const query = String(toolCall?.query || '');

    if (groupKey === ACTIVE_TOOL_WEB_TYPE) {
        const hasUrl = extractWebUrlsFromToolQuery(query).length > 0;
        if (hasUrl) return mode === 'cover' ? '覆盖网页读取' : '读取网页';
        return mode === 'cover' ? '覆盖联网搜索' : '联网搜索';
    }

    if (groupKey === ACTIVE_TOOL_KEYWORD_TYPE) {
        return mode === 'cover' ? '覆盖关键词检索' : '关键词检索';
    }

    if (groupKey === ACTIVE_TOOL_MEMORY_TYPE) {
        return mode === 'cover' ? '覆盖记忆检索' : '记忆检索';
    }

    // Anything else is a plugin tool: it goes by its own display name.
    const pluginLabel = String(toolCall?.name || '').trim() || '工具调用';
    return mode === 'cover' ? `覆盖${pluginLabel}` : pluginLabel;
};

export const TOOL_CALL_RUNNING_STATUSES = ['running', 'receiving', 'queued'];

export const getToolCallEffectiveStatus = (toolCall) => (
    toolCall?.status === 'continuing' ? 'done' : (toolCall?.status || 'queued')
);

export const getToolCallReasoningParts = (toolCalls) => (Array.isArray(toolCalls) ? toolCalls : [])
    .map(item => String(item?.reasoning || '').trim())
    .filter(Boolean)
    .filter((text, index, items) => items.indexOf(text) === index);

export const getAssistantReasoningText = (message) => {
    const parts = [];
    const seen = new Set();
    const appendPart = (value) => {
        const text = String(value || '').trim();
        if (!text || seen.has(text)) return;
        seen.add(text);
        parts.push(text);
    };

    appendPart(message?.reasoning);
    getToolCallReasoningParts(message?.toolCalls).forEach(appendPart);
    return parts.join('\n\n');
};

export const getToolCallStepText = (toolCall) => {
    const modeText = getToolCallModeText(toolCall);
    return `${modeText}: ${toolCall?.query ?? ''}`;
};

// The formatter escapes result bodies for the prompt (a quote or a tag inside
// retrieved text must not read as part of the block). The tool step shows the
// same block to the user, so it gets the text back.
export const decodeXmlText = (value) => String(value ?? '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
