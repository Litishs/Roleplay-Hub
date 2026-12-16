// context-viewer-snapshot — send-pipeline stage: the Context Viewer data
// snapshot for the request that is about to fly.
//
// Compute message-level World Info injections for Context Viewer. The caller
// defers this one tick (setTimeout 0): it walks every message and runs
// highlight regexes, which must not delay the request the user is waiting on.
//
// Extracted verbatim from useMessageSender.generateResponseCore (audit
// 2026-11-27 #7). Side effects are the two ref writes only.

const escapeHtml = (unsafe) => {
    if (!unsafe) return '';
    return unsafe
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#039;");
};

const getWorldInfoDisplayName = (entry) => entry.comment || entry.name || '未命名条目';

export function buildContextViewerSnapshot({
    messages,
    budgetedEntries,
    droppedEntries,
    floorInfo,
    getWorldInfoTriggerText,
    isRoleMemoryContextContent,
    isVectorMemoryRecallContent,
    lastContextMessages,
    lastTriggeredWorldInfos
}) {
    let globalInjectedWIs = budgetedEntries.map(entry => ({
        name: getWorldInfoDisplayName(entry),
        triggers: getWorldInfoTriggerText(entry)
    }));
    // 2026-12-11 (context audit P0-2): entries the token budget cut are listed
    // after the injected ones with a dropped marker — the cut must be visible
    // in the viewer instead of lorebook content vanishing silently.
    (Array.isArray(droppedEntries) ? droppedEntries : []).forEach(entry => {
        globalInjectedWIs.push({
            name: getWorldInfoDisplayName(entry),
            triggers: '已裁剪（超出预算）',
            dropped: true
        });
    });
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
}
