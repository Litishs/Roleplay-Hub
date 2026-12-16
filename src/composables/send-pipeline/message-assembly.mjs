// message-assembly — send-pipeline stage: request context assembly.
//
// Owns the prompt-part construction (preset grouping consumption, world-info
// position groups, character prelude, memory digest prefix), the base
// message list (greeting guard, memory-summary floor compression, token
// budget, CoT/citation/UI-template cleaning of history floors), the
// message-level injections (@D / user_top / assistant_top / UI-template
// instruction / active-tool payload) and the final apiMessages copy with
// the scheme-2 anti-degenerate reminder.
//
// Extracted from useMessageSender.generateResponseCore (audit 2026-11-27 #7)
// with the behavior locked by tests/send-pipeline-behavior.test.mjs and the
// placement contracts in memory-summary / memory-citation / composables
// contract tests updated to the new seam. Pure over its inputs except the
// documented pendingActiveToolContext ref consumption.

import { parseCot } from '../../modules/utils.mjs';
import { MEMORY_CITATION_INSTRUCTION } from '../../modules/memory-citation.mjs';
import { selectContextTurns } from '../../modules/context-window.mjs';
import { buildSkeletonBlock, SKELETON_WINDOW_TURNS } from '../../modules/story-skeleton.mjs';

// Scheme-2 anti-degenerate reminder (2026-09-04): some thinking-heavy
// models (e.g. deepseek-v4-flash) occasionally spend their whole output
// budget on reasoning and reply with an empty body ("reasoning without
// content").  We append a lightweight Chinese reminder to the LAST real
// user message in the request copy, asking the model to write an actual
// role-play reply after thinking.  It runs on the apiMessages copy (a
// fresh {role,name,content} map) so it never touches the persisted
// chatHistory.  Deliberately short and model-agnostic as a soft nudge
// (a hard system-prompt rule — scheme 1 — is held back for now).
const appendDegeneratePreventionReminder = (msgArray) => {
    if (!Array.isArray(msgArray) || msgArray.length === 0) return;
    const reminder = '（请在思考之后输出角色的正文回复，不要只输出思考）';
    const latestUserMessage = [...msgArray].reverse().find(message => {
        const content = String(message?.content || '');
        return message?.role === 'user'
            && content.trim()
            && !content.includes('<active_tool_results>');
    });
    if (!latestUserMessage) return;
    const currentContent = String(latestUserMessage.content || '').trimEnd();
    if (!currentContent.includes('不要在思考之后只输出思考') && !currentContent.includes(reminder)) {
        latestUserMessage.content = currentContent
            ? `${currentContent}\n${reminder}`
            : reminder;
    }
};

export function buildBaseMessages({
    // world-info scan output
    wiGroups,
    // presets (grouped consumption, D5.4)
    presets,
    presetGroups,
    normalizePreset,
    // character / persona
    currentCharacter,
    chatHistory,
    user,
    buildUserInfoPrompt,
    getCurrentCharacterPrompt,
    // system-prompt contributors
    buildActiveToolSystemPrompt,
    buildUiTemplateContextSystemPrompt,
    // memory
    memorySettings,
    memorySummaries,
    buildMemoryContextForPrompt,
    buildConversationTurnSnapshot,
    // Steward A2: completed-digest coverage for this conversation's turns —
    // same source the reconcile schedules against (ledger projected over the
    // live turn index), so injection and scheduling can never disagree.
    getCoveredTurnRanges,
    // history budget
    getContextTokenBudget,
    estimateMessagesTokens,
    estimateTokens,
    MIN_CONTEXT_FLOORS,
    postprocessedChatHistory,
    // history cleaning helpers
    stripUiTemplateContextInjection,
    stripUiTemplateUpdateBlock,
    stripDisabledImageGenContext,
    stripMemoryCitations
}) {
    // 分组消费（D5.4）：组级开关是总闸，组内预设开关是分闸——只合并「已启用分组」内
    // enabled 的预设；功能预设（第二/第三人称、COT）不受分组限制，始终按其自身开关参与。
    // 双内置组（默认预设1/默认预设2）各自带功能预设副本：同名功能预设优先取启用分组内
    // 的条目，其他分组的副本不再重复注入（顺带修复旧版"基于默认预设新建"副本双注入）。
    const activeGroupId = presetGroups.value.find(g => g.enabled)?.id || 'default';
    const activeGroupPresetNames = new Set(
        presets.value.filter(p => p.group === activeGroupId).map(p => p.name)
    );
    const enabledPresets = presets.value
        .map(normalizePreset)
        .filter(p => p.enabled && p.content.trim())
        .filter(p => p.group === activeGroupId
            || ((p.systemManaged || p.name === 'COT') && !activeGroupPresetNames.has(p.name)));
    const systemPresets = enabledPresets.filter(p => p.role === 'system');
    const messagePresets = enabledPresets.filter(p => p.role === 'user' || p.role === 'assistant');
    const systemPresetPrompt = systemPresets
        .filter(p => p.name === '破限')
        .map(p => p.content)
        .join('\n\n');
    const otherPresets = systemPresets.filter(p => p.name !== '破限');

    const charPrompt = getCurrentCharacterPrompt();
    const mesExample = currentCharacter.value.mes_example;

    const userPrompt = buildUserInfoPrompt();

    // Helper to join content with comments
    const joinContent = (entries) => entries.map(e => `[${e.comment || 'Entry'}]\n${e.content}`).join('\n\n');

    // Build System Prompt
    let systemPromptParts = [];

    // 1. Presets (只有设定环境的破限预设保留在 system 中)
    if (systemPresetPrompt) systemPromptParts.push(systemPresetPrompt);

    // 2. System Top WI
    if (wiGroups.system_top.length > 0) systemPromptParts.push(joinContent(wiGroups.system_top));

    // 3. Global Notes
    if (wiGroups.global_note.length > 0) systemPromptParts.push(joinContent(wiGroups.global_note));

    // 4. Other Presets (辅助约束 - 提前于角色设定)
    if (otherPresets.length > 0) {
        systemPromptParts.push(`[System Presets]\n${otherPresets.map(p => p.content).join('\n\n---\n\n')}`);
    }

    systemPromptParts.push(`[Style Priority]\n开场白和历史消息只用于理解剧情事实、人物关系和场景状态，不作为文风模板；不要继承或模仿开场白、前文回复的句式、语气密度、段落节奏或排版习惯。最终回复的文风必须优先遵守上方系统预设中的规定文风。`);

    // 5. Character pre-dialogue context (user side)
    const characterPreludeParts = [];
    if (wiGroups.before_char.length > 0) {
        characterPreludeParts.push(joinContent(wiGroups.before_char));
    }
    let charDefinitionParts = [`[Character]`, charPrompt];
    if (mesExample && mesExample.trim()) {
        charDefinitionParts.push(mesExample);
    }
    // Story director: the plot direction / staging requirements the
    // user set for this character, injected every turn.
    // This is the "story steering wheel" — the user writes the
    // direction, the model performs along it, preventing plot drift
    // in long conversations.
    const storyDirector = String(currentCharacter?.value?.storyDirector || '').trim();
    if (storyDirector) {
        charDefinitionParts.push(`[Story Direction]\n${storyDirector}`);
    }
    characterPreludeParts.push(charDefinitionParts.join('\n\n'));
    if (wiGroups.after_char.length > 0) {
        characterPreludeParts.push(joinContent(wiGroups.after_char));
    }
    const characterPreludePrompt = characterPreludeParts.join('\n\n');

    // 6. User Info (Moved to end)
    systemPromptParts.push(userPrompt);

    const activeToolPrompt = buildActiveToolSystemPrompt();
    if (activeToolPrompt) systemPromptParts.push(activeToolPrompt);

    const uiTemplateContextPrompt = buildUiTemplateContextSystemPrompt();
    if (uiTemplateContextPrompt) systemPromptParts.push(uiTemplateContextPrompt);

    // 记忆背景（滚动摘要 + 动态信息卡）：固定注入前缀，不随历史楼层压缩裁剪
    const timelineDigestText = memorySettings.enabled
        ? buildMemoryContextForPrompt()
        : '';

    // [M12] handles only exist when the TOC actually carries one; asking
    // for citations without visible refs invites the model to invent them.
    if (timelineDigestText.includes('[M')) {
        systemPromptParts.push(MEMORY_CITATION_INSTRUCTION);
    }

    const systemPrompt = systemPromptParts.join('\n\n');
    const systemWorldInfo = [
        ...wiGroups.system_top,
        ...wiGroups.global_note
    ];

    // Base Messages
    let messages = [
        {
            role: 'system',
            content: systemPrompt,
            _worldInfoEntries: systemWorldInfo
        }
    ];

    let safeTargetLimit = 1;
    messagePresets.forEach(preset => {
        messages.push({
            role: preset.role,
            content: preset.content
        });
    });
    safeTargetLimit += messagePresets.length;

    if (characterPreludePrompt) {
        messages.push({
            role: 'user',
            content: characterPreludePrompt,
            _worldInfoEntries: [
                ...wiGroups.before_char,
                ...wiGroups.after_char
            ]
        });
        safeTargetLimit += 1;
    }

    if (timelineDigestText) {
        messages.push({
            role: 'user',
            content: timelineDigestText
        });
        safeTargetLimit += 1;
    }

    // Steward M2: the skeleton block lands between the memory digest and the
    // history (same slot whether or not a digest exists); the compression
    // stage fills it below.
    const skeletonSlot = messages.length;

    // 确保开场白存在 (Double check for First Message)
    // 如果聊天记录为空，或者第一条不是开场白，且角色有开场白，则手动添加
    // 注意：通常 chatHistory 会包含开场白，这里是为了响应用户反馈的强制保险
    const hasFirstMesInHistory = chatHistory.value.length > 0 &&
        chatHistory.value[0].role === 'assistant' &&
        chatHistory.value[0].content === currentCharacter.value.first_mes;

    // 如果当前历史记录的第一条是“总结”消息，则认为开场白已被总结包含，不再强制补录开场白
    if (!hasFirstMesInHistory && currentCharacter.value.first_mes) {
        messages.push({
            role: 'assistant',
            name: currentCharacter.value.name,
            content: currentCharacter.value.first_mes
        });
    }

    // 记忆压缩：新引擎（滚动摘要）保留最近 keepFloors 轮原文，更早轮次由摘要覆盖；
    // 旧模式逻辑仅在派生摘要层尚未建立时保留（过渡，P3 移除）。
    let chatHistoryForContext = postprocessedChatHistory.map((message, index) => ({
        ...message,
        _contextFloor: index + 1
    }));

    // 记忆压缩（steward A2，covered-first eviction）：窗口外的轮次只有在
    // 已完成摘要覆盖时才离开逐字窗口；未覆盖的轮次原地保留（fail open），
    // 请求可以变大，但故事不会无声消失。被摘要覆盖的轮次由记忆摘要块代表；
    // 保留的窗口外轮次打上 _contextZone:'held' 供上下文查看器解释。
    // 下面的 token 预算循环仍是硬兜底，预算吃紧时依旧从最旧的楼层收起。
    // Steward M2：被覆盖且在骨架回溯窗内的轮次另给一行逐轮梗概（机械截取，
    // 不调模型），插在记忆摘要块之后、逐字历史之前。
    let skeletonText = '';
    if (memorySettings.enabled
        && memorySummaries.value
        && (memorySummaries.value.short || memorySummaries.value.long)) {
        const totalFloors = chatHistoryForContext.length;
        const keepCount = memorySettings.keepFloors;
        if (totalFloors > keepCount) {
            const contextSnapshot = buildConversationTurnSnapshot(chatHistoryForContext, { alreadyPostprocessed: true });
            const floorToTurn = new Map();
            contextSnapshot.turns.forEach((turnInfo, turnIndex) => {
                (Array.isArray(turnInfo.messageIndexes) ? turnInfo.messageIndexes : []).forEach(messageIndex => floorToTurn.set(messageIndex, turnIndex + 1));
            });
            const selection = selectContextTurns({
                totalFloors,
                keepFloors: keepCount,
                turnFloors: contextSnapshot.turns.map(turnInfo => (Array.isArray(turnInfo.messageIndexes) ? turnInfo.messageIndexes : [])),
                coveredRanges: typeof getCoveredTurnRanges === 'function' ? (getCoveredTurnRanges() || []) : []
            });
            const skeletonTurnTexts = new Map();
            chatHistoryForContext.forEach((message, index) => {
                const turn = floorToTurn.get(index);
                if (turn === undefined || selection.zones.get(turn) !== 'covered') return;
                const slot = skeletonTurnTexts.get(turn) || {};
                if (slot.userText === undefined && message.role === 'user') slot.userText = message.content;
                if (slot.assistantText === undefined && message.role === 'assistant') slot.assistantText = message.content;
                skeletonTurnTexts.set(turn, slot);
            });
            // Steward M2: the skeleton window pins its right edge to the
            // covered upper bound, NOT the live turn count — the covered set
            // is frozen between digest landings, so the block stays
            // byte-identical within a batch (prefix-cache friendly) and only
            // re-computes on a landing, together with the rest of the regroup.
            // M5-C1: the recency window is tier-driven via
            // memorySettings.skeletonWindowTurns; callers that predate the
            // tiers (evaluation harnesses) fall back to the historical 30.
            const coveredRangesNow = typeof getCoveredTurnRanges === 'function' ? (getCoveredTurnRanges() || []) : [];
            const coveredUpper = coveredRangesNow.reduce((upper, range) => Math.max(upper, range.toTurn), 0);
            const skeletonWindowTurns = Number(memorySettings.skeletonWindowTurns) > 0
                ? Math.floor(Number(memorySettings.skeletonWindowTurns))
                : SKELETON_WINDOW_TURNS;
            const skeletonCut = coveredUpper - skeletonWindowTurns;
            skeletonText = buildSkeletonBlock({
                turns: [...skeletonTurnTexts.entries()]
                    .filter(([turn]) => turn > skeletonCut)
                    .map(([turn, texts]) => ({
                        turn,
                        userText: String(texts.userText || ''),
                        assistantText: String(texts.assistantText || '')
                    }))
            });
            chatHistoryForContext = chatHistoryForContext
                .map((message, index) => {
                    const turn = floorToTurn.get(index);
                    if (turn === undefined || selection.zones.get(turn) !== 'held') return message;
                    return { ...message, _contextZone: 'held' };
                })
                .filter((message, index) => {
                    const turn = floorToTurn.get(index);
                    return turn === undefined || selection.zones.get(turn) !== 'covered';
                });
        }
    }
    if (skeletonText) {
        messages.splice(skeletonSlot, 0, { role: 'user', content: skeletonText, _contextSkeleton: true });
        safeTargetLimit += 1;
    }

    // 添加聊天记录（按 token 预算保留最近楼层，至少保留现场窗口下限）
    const contextBudget = getContextTokenBudget();
    let budgetedChatHistory = chatHistoryForContext;
    if (contextBudget > 0 && chatHistoryForContext.length > MIN_CONTEXT_FLOORS) {
        const prefixTokens = estimateMessagesTokens(messages) + estimateTokens(timelineDigestText);
        const historyBudget = Math.max(0, contextBudget - prefixTokens);
        let used = 0;
        let keepCount = 0;
        for (let i = chatHistoryForContext.length - 1; i >= 0; i--) {
            const est = estimateTokens(chatHistoryForContext[i].content || '');
            if (keepCount >= MIN_CONTEXT_FLOORS && used + est > historyBudget) break;
            used += est;
            keepCount++;
        }
        if (keepCount < chatHistoryForContext.length) {
            budgetedChatHistory = chatHistoryForContext.slice(-Math.max(MIN_CONTEXT_FLOORS, keepCount));
        }
    }
    messages = messages.concat(budgetedChatHistory
        .map((m, _index) => {
            const sourceIndexes = Array.isArray(m._sourceIndexes) ? m._sourceIndexes : [];
            const sourceMessages = sourceIndexes.length > 0
                ? sourceIndexes.map(sourceIndex => chatHistory.value[sourceIndex]).filter(source => source && source.role === m.role)
                : [m];
            const cleanSourceContent = (source) => {
                // Remove CoT content from history messages before sending to AI.
                const parsedData = parseCot(source.content || '');
                // Citations are display-only: history sent back to the
                // model must never contain them.
                let content = stripMemoryCitations(stripUiTemplateUpdateBlock(stripDisabledImageGenContext(stripUiTemplateContextInjection(parsedData.main))));
                const cleanSys = stripDisabledImageGenContext(parsedData.sys || '');
                if (cleanSys && source.role === 'user') {
                    content += '\n\n[系统指令: ' + cleanSys + ']';
                }
                return content.trim();
            };
            const cleanContent = sourceMessages
                .map(cleanSourceContent)
                .filter(Boolean)
                .join('\n\n');

            return {
                role: m.role === 'user' ? 'user' : 'assistant',
                name: m.name || (m.role === 'user' ? user.name : currentCharacter.value.name),
                content: cleanContent,
                _sourceIndexes: sourceIndexes,
                _contextFloor: m._contextFloor
            };
        })
        .filter(m => String(m.content || '').trim())
    );

    return { messages, safeTargetLimit };
}

export function applyMessageInjections({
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
}) {
    // Helper to join content with comments
    const joinContent = (entries) => entries.map(e => `[${e.comment || 'Entry'}]\n${e.content}`).join('\n\n');

    // Handle @D (At Depth) and other message-level injections
    const processMessageInjections = (msgArray) => {
        let finalMessages = [...msgArray];
        // At Depth
        if (wiGroups.at_depth.length > 0) {
            wiGroups.at_depth.sort((a, b) => (a.order || 0) - (b.order || 0));
            const reversedHistory = [...finalMessages].reverse();

            wiGroups.at_depth.forEach(entry => {
                const depth = entry.depth !== undefined ? entry.depth : 4;
                const content = `[${entry.comment || 'Entry'}]\n${entry.content}`;

                // Find the correct insertion point from the end of the array
                let countdown = depth;
                let targetIndex = -1;
                for (let i = 0; i < reversedHistory.length; i++) {
                    // We only count user/assistant pairs as "turns" for depth
                    if (reversedHistory[i].role === 'user' || reversedHistory[i].role === 'assistant') {
                        countdown--;
                    }
                    if (countdown < 0) {
                        targetIndex = reversedHistory.length - 1 - i;
                        break;
                    }
                }
                // 如果 depth 超出历史记录长度，或计算出的 targetIndex 会破坏破限多轮对话的顺序，则进行保护
                if (targetIndex < safeTargetLimit) targetIndex = safeTargetLimit;

                finalMessages.splice(targetIndex, 0, {
                    role: 'user',
                    content,
                    _worldInfoEntries: [entry]
                });
            });
        }

        // User Top
        if (wiGroups.user_top.length > 0) {
            const content = joinContent(wiGroups.user_top);
            const lastUserMessage = finalMessages.slice().reverse().find(m => m.role === 'user');
            if (lastUserMessage) {
                lastUserMessage.content = `${content}\n\n${lastUserMessage.content}`;
                lastUserMessage._worldInfoEntries = [
                    ...(lastUserMessage._worldInfoEntries || []),
                    ...wiGroups.user_top
                ];
            }
        }

        // Assistant Top
        if (wiGroups.assistant_top.length > 0) {
            const content = joinContent(wiGroups.assistant_top);
            // This should be injected into the *next* assistant message,
            // so we add it as a system message right before the end.
            finalMessages.push({
                role: 'system',
                content: `[Instructions for next message]\n${content}`,
                _worldInfoEntries: wiGroups.assistant_top
            });
        }

        // UI 模板变量更新指令（B1）：不再插入对话中部（原 insertUserMessageAtDepth(..., 1)），
        // 改为追加到最末尾，与 assistant_top 的 "Instructions for next message" 风格一致。
        // 保证主模型读到的是最后一条指令，避免中部插入被截断或淹没。
        const mainModelUiTemplatePrompt = buildMainModelUiTemplateUpdatePrompt();
        if (mainModelUiTemplatePrompt) {
            finalMessages.push({
                role: 'system',
                content: `[Instructions for next message]\n${mainModelUiTemplatePrompt}`
            });
        }

        return finalMessages;
    };

    let injectedMessages = processMessageInjections(messages);
    injectedMessages = appendActiveToolReminderToLatestUserMessage(injectedMessages);
    const activeToolContextPayload = pendingActiveToolContext.value || (activeToolDepth > 0 ? buildActiveToolResultPayload() : '');
    if (activeToolContextPayload) {
        injectedMessages.push({
            role: 'user',
            content: activeToolContextPayload
        });
        pendingActiveToolContext.value = '';
    }
    injectedMessages = postprocessContextMessages(injectedMessages).map((message, index, array) => ({
        ...message,
        content: processRegex(message.content || '', {
            isPrompt: true,
            role: message.role,
            depth: array.length - 1 - index
        })
    }));

    return injectedMessages;
}

export function buildApiMessages({ messages, appendMessageImageDescriptions }) {
    const apiMessages = messages.map((message) => ({
        role: message.role,
        name: message.name,
        // Attached-image descriptions (<user_image_context>) join the
        // message text at request-build time only; the stored message
        // keeps its original content.  _sourceIndexes resolve back to
        // chatHistory so merged turns keep their attachments.
        content: appendMessageImageDescriptions(message, message.content)
    }));
    appendDegeneratePreventionReminder(apiMessages);
    return apiMessages;
}

export { appendDegeneratePreventionReminder };
