// useStoryBranching — story branch creation (Phase 3.0, roadmap 3.0)
//
// Owns createStoryBranch, previously inlined in app.mjs setup(): snapshots
// the parent branch chat/memories/ledger (optionally forking at a specific
// assistant message), seeds the new branch scope, registers the branch,
// switches into it and rolls everything back on failure. A fork that cuts
// the parent timeline trims the child's derived memory with the v6 ledger
// filter — an entry survives iff every message it consumed survived, so
// post-fork events cannot leak into the child (no API call, no rebuild).
// Branches created before the ledger existed fall back to rebuilding the
// final-state summary/profile layers from the child's own chat. The moved
// code follows the app.mjs original; the shared mutable guards/refs it
// mutates are reached through setter bridges (deps are passed by value, so
// raw reassignment cannot reach the app.mjs bindings):
// _isApplyingCharacterScopedData via the existing
// setApplyingCharacterScopedData bridge, plus dedicated setters for
// _memoriesLoaded / _classicMemoriesLoaded; the storage handle is read
// through getDb()
// because app.mjs reassigns the db binding (same accessor pattern as
// useCardOperations).
//
// Pattern contract (deps-injecting logic factory, see useMessageSender.mjs):
// - storyBranchApi is recreated from direct story-branch.mjs imports (the
//   block only uses createId / defaultBranchName; the alias stays truthy so
//   the api-vs-fallback branches behave identically); generateUUID and
//   getMemoryEmptyTurnsKey come from utils / memory-utils module imports.
// Contract locks: tests/story-branch-contract.test.mjs, tests/composables-contract.test.mjs.

import { generateUUID } from '../modules/utils.mjs';
import { filterLedgerForBranch, normalizeLedger } from '../modules/memory-ledger.mjs';
import { createId as rphBranchCreateId, defaultBranchName as rphBranchDefaultBranchName } from '../modules/story-branch.mjs';

export function useStoryBranching(deps) {
    const {
        // branch / chat / memory state
        currentCharacter,
        chatHistory,
        classicMemories,
        storyBranches,
        currentStoryBranch,
        memorySummaries,
        memoryProfile,
        memoryLedger,
        selectedStoryBranchId,
        activeStoryBranchId,
        storyBranchSwitching,
        globalUiTemplates,
        // shared guard bridges
        setApplyingCharacterScopedData,
        finishApplyingCharacterScopedData,
        setClassicMemoriesLoaded,
        setMemorySummaries,
        setMemoryProfile,
        setMemoryLedger,
        getDb,
        // storage layer
        flushCurrentBranchState,
        flushPendingChatHistorySave,
        getStoryBranchScopeId,
        getStoredChatHistoryWithRetry,
        getScopedStoredValue,
        setScopedStoredValue,
        deleteScopedStoredValue,
        setStoredValue,
        cloneForStorage,
        resetPersistedChatBaseline,
        saveMemorySettingsNow,
        saveStoryBranchesForCharacter,
        // memory ledger projection (v6 §7: branch inheritance is a filter)
        buildMemorySummariesProjection,
        // context / runtime helpers
        buildConversationTurnSnapshot,
        getPostprocessedChatMessages,
        serializeChatMessage,
        prepareLoadedChatHistoryForDisplay,
        createInitialChatHistory,
        prepareClassicMemoriesForRuntime,
        copyUiTemplateRuntimeForBranch,
        loadGlobalUiTemplateRuntimeForCharacter,
        ensureGlobalUiTemplates,
        resetChatRenderWindow,
        scrollChatToBottom,
        showToast
    } = deps;
    const storyBranchApi = () => ({ createId: rphBranchCreateId, defaultBranchName: rphBranchDefaultBranchName });
        const createStoryBranch = async (forkMessageIndex = null) => {
            const char = currentCharacter.value;
            if (!char?.uuid || storyBranchSwitching.value) return;
            const forkFromMessage = Number.isInteger(forkMessageIndex);
            const forkMessage = forkFromMessage ? chatHistory.value[forkMessageIndex] : null;
            if (forkFromMessage && forkMessage?.role !== 'assistant') return;
            const forkMessageId = forkMessage?.id;
            const parent = forkFromMessage
                ? currentStoryBranch.value
                : storyBranches.value.find(branch => branch.id === selectedStoryBranchId.value)
                || currentStoryBranch.value;
            if (!parent) return;
            storyBranchSwitching.value = true;
            let createdBranch = null;
            const previousState = {
                activeId: activeStoryBranchId.value,
                chatHistory: chatHistory.value,
                classicMemories: classicMemories.value,
                summaries: memorySummaries.value,
                profile: memoryProfile.value,
                ledger: memoryLedger.value
            };
            try {
                if (!await flushCurrentBranchState()) return;
                const parentId = parent.id;
                const parentScopeId = getStoryBranchScopeId(char.uuid, parentId);
                const api = storyBranchApi();
                const branchId = api ? api.createId() : generateUUID();
                const branchScopeId = getStoryBranchScopeId(char.uuid, branchId);
                createdBranch = { branchId, branchScopeId, parentId };
                const branchNumber = storyBranches.value.filter(branch => branch.id !== 'main').length + 1;
                const branchName = api ? api.defaultBranchName(branchNumber) : `分支 ${branchNumber}`;
                const now = Date.now();
                const [savedChat, savedClassicMemories, savedSummaries, savedProfile, savedLedger] = await Promise.all([
                    getStoredChatHistoryWithRetry(parentScopeId),
                    getScopedStoredValue('classic_memories', parentScopeId),
                    getScopedStoredValue('memory_summaries', parentScopeId),
                    getScopedStoredValue('memory_profile', parentScopeId),
                    getScopedStoredValue('memory_ledger', parentScopeId)
                ]);
                let branchChat = Array.isArray(savedChat) ? savedChat : [];
                let branchClassicMemories = Array.isArray(savedClassicMemories) ? savedClassicMemories : [];
                let branchSummaries = savedSummaries && typeof savedSummaries === 'object' ? { ...savedSummaries } : null;
                let branchProfile = savedProfile && typeof savedProfile === 'object' ? { ...savedProfile } : null;
                let branchLedger = savedLedger && typeof savedLedger === 'object' ? normalizeLedger(savedLedger) : null;
                let forkTurn = null;
                if (forkFromMessage) {
                    let sourceIndex = forkMessageId
                        ? branchChat.findIndex(message => message?.id === forkMessageId)
                        : forkMessageIndex;
                    if (sourceIndex < 0 && Array.isArray(chatHistory.value)) {
                        const memorySourceIndex = forkMessageId
                            ? chatHistory.value.findIndex(message => message?.id === forkMessageId)
                            : forkMessageIndex;
                        if (memorySourceIndex >= 0 && chatHistory.value[memorySourceIndex]?.role === 'assistant') {
                            branchChat = chatHistory.value.map(message => serializeChatMessage(message, 'final'));
                            sourceIndex = memorySourceIndex;
                        }
                    }
                    if (sourceIndex < 0 || branchChat[sourceIndex]?.role !== 'assistant') {
                        throw new Error('目标消息已发生变化，请重试');
                    }
                    const parentTurnCount = buildConversationTurnSnapshot(
                        prepareLoadedChatHistoryForDisplay(branchChat),
                        { includeSystem: false }
                    ).turns.length;
                    branchChat = branchChat.slice(0, sourceIndex + 1);
                    forkTurn = buildConversationTurnSnapshot(
                        prepareLoadedChatHistoryForDisplay(branchChat),
                        { includeSystem: false }
                    ).turns.length;
                    branchClassicMemories = branchClassicMemories.filter(memory => Number(memory?.turn) <= forkTurn);
                    // The legacy memory_profile key is final-state text; v6 fact
                    // entries follow the covers filter below, so only this
                    // pre-L4 copy needs a mid-history reset.
                    if (forkTurn < parentTurnCount) {
                        branchProfile = null;
                    }
                    if (branchLedger) {
                        // v6 §7: an entry survives iff every message it consumed
                        // survived. Structural guarantee — zero API calls, no
                        // rebuild, no amnesia window. Pins (covers:[]) follow the
                        // branch by definition.
                        const survivorIds = new Set(branchChat.map(message => message?.id).filter(Boolean));
                        branchLedger = filterLedgerForBranch(branchLedger, survivorIds);
                        branchSummaries = buildMemorySummariesProjection
                            ? buildMemorySummariesProjection(branchLedger, branchChat)
                            : branchSummaries;
                    } else if (forkTurn < parentTurnCount) {
                        // Legacy fallback (data without covers): final-state
                        // summary text cannot be trimmed, rebuild from raw chat.
                        branchSummaries = { long: '', short: '', batches: [], updatedAt: now };
                    } else if (branchSummaries && Array.isArray(branchSummaries.batches)) {
                        branchSummaries.batches = branchSummaries.batches.filter(b => Number(b?.toTurn) <= forkTurn);
                    }
                } else if (branchLedger && buildMemorySummariesProjection) {
                    // Full-timeline fork: every cover survives; refresh the
                    // projection from the copied ledger.
                    branchSummaries = buildMemorySummariesProjection(branchLedger, branchChat);
                }
                await setScopedStoredValue('chat', branchScopeId, branchChat, { clone: false });
                await setScopedStoredValue('classic_memories', branchScopeId, branchClassicMemories, { clone: false });
                if (branchSummaries) {
                    await setScopedStoredValue('memory_summaries', branchScopeId, cloneForStorage(branchSummaries), { clone: false });
                }
                if (branchProfile) {
                    await setScopedStoredValue('memory_profile', branchScopeId, cloneForStorage(branchProfile), { clone: false });
                }
                if (branchLedger) {
                    await setScopedStoredValue('memory_ledger', branchScopeId, cloneForStorage(branchLedger), { clone: false });
                }
                copyUiTemplateRuntimeForBranch(parentScopeId, branchScopeId, forkTurn);
                const floorCount = getPostprocessedChatMessages(branchChat, { includeSystem: false }).length;
                const wordCount = branchChat.reduce((sum, message) => sum + String(message?.content || '').length, 0);
                storyBranches.value.push({
                    id: branchId,
                    name: branchName,
                    parentId,
                    createdAt: now,
                    updatedAt: now,
                    forkFloor: floorCount,
                    floorCount,
                    messageCount: branchChat.filter(message => ['user', 'assistant'].includes(message?.role)).length,
                    wordCount
                });
                activeStoryBranchId.value = branchId;
                selectedStoryBranchId.value = branchId;
                await Promise.all([
                    saveStoryBranchesForCharacter(char),
                    saveMemorySettingsNow(),
                    setStoredValue('global_ui_templates', globalUiTemplates.value)
                ]);
                loadGlobalUiTemplateRuntimeForCharacter(char);
                setApplyingCharacterScopedData(true);
                resetChatRenderWindow();
                chatHistory.value = branchChat.length
                    ? prepareLoadedChatHistoryForDisplay(branchChat)
                    : createInitialChatHistory(char);
                // Data-safety P1 (plan §5.1): branchChat just landed via
                // replaceChat, so the diff baseline must mirror it from the
                // first save — without this the new scope saved as upsert-only
                // and deletes inside the fresh branch never reached the DB.
                resetPersistedChatBaseline(branchScopeId, chatHistory.value);
                classicMemories.value = prepareClassicMemoriesForRuntime(branchClassicMemories);
                setMemorySummaries(branchSummaries ? cloneForStorage(branchSummaries) : null);
                setMemoryProfile(branchProfile ? cloneForStorage(branchProfile) : null);
                setMemoryLedger(branchLedger ? cloneForStorage(branchLedger) : null);
                setClassicMemoriesLoaded(true);
                finishApplyingCharacterScopedData();
                showToast(`已创建并进入“${branchName}”`, 'success');
                await scrollChatToBottom();
            } catch (error) {
                setApplyingCharacterScopedData(false);
                if (createdBranch) {
                    storyBranches.value = storyBranches.value.filter(branch => branch.id !== createdBranch.branchId);
                    activeStoryBranchId.value = previousState.activeId;
                    selectedStoryBranchId.value = previousState.activeId;
                    chatHistory.value = previousState.chatHistory;
                    classicMemories.value = previousState.classicMemories;
                    setMemorySummaries(previousState.summaries);
                    setMemoryProfile(previousState.profile);
                    setMemoryLedger(previousState.ledger);
                    // Data-safety P1 (plan §5.1): the rollback must leave the
                    // diff baseline anchored to the restored scope, not
                    // dangling on whatever the failed path touched. Drain the
                    // queue first (the save lane serializes draft writes too),
                    // then re-anchor to the restored in-memory content.
                    try {
                        await flushPendingChatHistorySave();
                    } catch (_) { /* a failed queued write must not block the rollback */ }
                    resetPersistedChatBaseline(getStoryBranchScopeId(char.uuid, previousState.activeId), chatHistory.value);
                    ensureGlobalUiTemplates().forEach(template => {
                        if (template.runtimeByCharacter) delete template.runtimeByCharacter[createdBranch.branchScopeId];
                    });
                    loadGlobalUiTemplateRuntimeForCharacter(char);
                    await Promise.allSettled([
                        deleteScopedStoredValue('chat', createdBranch.branchScopeId),
                        deleteScopedStoredValue('classic_memories', createdBranch.branchScopeId),
                        deleteScopedStoredValue('memory_summaries', createdBranch.branchScopeId),
                        deleteScopedStoredValue('memory_profile', createdBranch.branchScopeId),
                        deleteScopedStoredValue('memory_ledger', createdBranch.branchScopeId),
                        getDb() ? getDb().deleteFragments(createdBranch.branchScopeId) : Promise.resolve(),
                        saveStoryBranchesForCharacter(char),
                        saveMemorySettingsNow(),
                        setStoredValue('global_ui_templates', globalUiTemplates.value)
                    ]);
                }
                console.error('Failed to create story branch:', error);
                showToast(`创建分支失败：${error.message || '请稍后重试'}`, 'error');
            } finally {
                storyBranchSwitching.value = false;
            }
        };    return { createStoryBranch };
}
