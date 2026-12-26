// useUiTemplateRuntime — UI template per-turn runtime state (arch slimming C8).
//
// Owns the runtime ledger previously inlined in app.mjs setup(): building a
// template's state at a given turn, rebuilding it from change logs, pruning
// changes from a turn, the clear-chat reset, the per-character runtime keyed
// by story-branch scope (save / load / branch copy) and the swipe-candidate
// turn-segment extract/swap. The moved code is byte-identical to the app.mjs
// originals.
//
// Pattern contract (deps-injecting logic factory, see useMessageSender.mjs):
// - app.mjs folds the C7 library products into one `library` domain object
//   (activeUiTemplates / currentUiTemplates / ensureGlobalUiTemplates /
//   renderUiTemplateHtml) and the pipeline wiring into a `pipeline` domain
//   object (status = uiTemplateUpdateStatus, mark / abort late-bound because
//   useUiTemplatePipeline is created later in setup); both are destructured
//   back to the original local names so the moved bodies stay byte-identical.
//   (C9's buildUiTemplateContextSystemPrompt will need settings and
//   getLatestCompleteConversationTurn when it joins this composable.)
// - getStoryBranchScopeId is app.mjs's wrapper (other domains consume it) and
//   is passed as a key, as is cloneForStorage (app.mjs-local storage clone);
//   the engine pure functions come from ui-template-engine.mjs.
// - The creation call replaces the old attachUiTemplateBlocksToLastAssistant
//   declaration site: everything it needs is declared above it, and the
//   consumers below (the analysis pipeline, the sender wiring, the branch and
//   character flows) only destructure the products.
// Contract locks: tests/composables-contract.test.mjs,
// tests/use-ui-template-runtime.test.mjs.

import engine from '../modules/ui-template-engine.mjs';

const { cloneUiObject, inferInitialUiTemplateState, setUiTemplateValue } = engine || {};

export function useUiTemplateRuntime(deps) {
    const {
        currentCharacter,
        library,
        chatHistory,
        getStoryBranchScopeId,
        activeStoryBranchId,
        pipeline,
        buildConversationTurnSnapshot,
        getLastAssistantMessage,
        cloneForStorage
    } = deps;
    const { activeUiTemplates, currentUiTemplates, ensureGlobalUiTemplates, renderUiTemplateHtml } = library;
    const { status: uiTemplateUpdateStatus, mark: markUiTemplateStatus, abort: abortUiTemplateUpdate } = pipeline;

    const attachUiTemplateBlocksToLastAssistant = ({ excludeTemplateIds = new Set(), targetMessageId = null } = {}) => {
        const targetMessage = targetMessageId
            ? chatHistory.value.find(msg => msg && msg.role === 'assistant' && msg.id === targetMessageId)
            : getLastAssistantMessage();
        if (!targetMessage) return false;
        // Each panel keeps its template name next to its markup (same index),
        // so the status dock can label it; older histories without the names
        // fall back to a positional label.
        const panels = (placement) => activeUiTemplates.value
            .filter(template => template.placement === placement && !excludeTemplateIds.has(template.id))
            .map(template => ({ html: renderUiTemplateHtml(template), name: template.name || '' }))
            .filter(panel => panel.html);
        const topPanels = panels('top');
        const bottomPanels = panels('bottom');
        const top = topPanels.map(panel => panel.html);
        const bottom = bottomPanels.map(panel => panel.html);
        targetMessage.uiTemplateBlocks = {
            top,
            bottom,
            topNames: topPanels.map(panel => panel.name),
            bottomNames: bottomPanels.map(panel => panel.name),
            updatedAt: Date.now()
        };
        return top.length > 0 || bottom.length > 0;
    };

    const buildUiTemplateStateAtTurn = (template, turn) => {
        let state = cloneUiObject(inferInitialUiTemplateState(template));
        const logs = Array.isArray(template.changeLog)
            ? template.changeLog
                .filter(log => Number(log.turn || 0) <= turn)
                .sort((a, b) => (a.turn || 0) - (b.turn || 0) || (a.time || 0) - (b.time || 0))
            : [];
        logs.forEach(log => {
            Object.entries(log.changes || {}).forEach(([key, change]) => {
                if (change && Object.prototype.hasOwnProperty.call(change, 'to')) {
                    state = setUiTemplateValue(state, key, change.to);
                }
            });
        });
        return state;
    };

    const rebuildUiTemplateStateFromLogs = (template, remainingLogs, _allLogs) => {
        let rebuilt = cloneUiObject(inferInitialUiTemplateState(template));
        [...remainingLogs]
            .sort((a, b) => (a.time || 0) - (b.time || 0))
            .forEach(log => {
                Object.entries(log.changes || {}).forEach(([key, change]) => {
                    if (change && Object.prototype.hasOwnProperty.call(change, 'to')) {
                        rebuilt = setUiTemplateValue(rebuilt, key, change.to);
                    }
                });
            });
        template.variableState = rebuilt;
    };

    const pruneUiTemplateChangesFromTurn = (turn) => {
        if (!Number.isFinite(turn) || turn < 1) return { logs: 0, blocks: 0 };
        let removedLogs = 0;
        currentUiTemplates.value.forEach(template => {
            const allLogs = Array.isArray(template.changeLog) ? template.changeLog : [];
            const remainingLogs = allLogs.filter(log => (log.turn || 0) < turn);
            removedLogs += allLogs.length - remainingLogs.length;
            if (allLogs.length !== remainingLogs.length) {
                rebuildUiTemplateStateFromLogs(template, remainingLogs, allLogs);
                template.changeLog = remainingLogs;
            }
        });

        let removedBlocks = 0;
        const snapshot = buildConversationTurnSnapshot();
        const blockMessageIndexes = new Set();
        snapshot.turns.forEach(turnInfo => {
            if ((turnInfo.turn || 0) < turn) return;
            (turnInfo.sourceIndexes || []).forEach(sourceIndex => blockMessageIndexes.add(sourceIndex));
        });
        blockMessageIndexes.forEach(msgIndex => {
            const msg = chatHistory.value[msgIndex];
            if (msg?.role === 'assistant' && msg.uiTemplateBlocks) {
                delete msg.uiTemplateBlocks;
                removedBlocks++;
            }
        });

        if (uiTemplateUpdateStatus.targetMessageId) {
            const targetStillExists = chatHistory.value.some(msg => msg.id === uiTemplateUpdateStatus.targetMessageId);
            if (!targetStillExists) {
                abortUiTemplateUpdate(uiTemplateUpdateStatus.targetMessageId);
            }
        }

        return { logs: removedLogs, blocks: removedBlocks };
    };

    const resetUiTemplateRuntimeState = () => {
        abortUiTemplateUpdate();
        currentUiTemplates.value.forEach(template => {
            template.variableState = cloneUiObject(template.initialVariableState || {});
            template.changeLog = [];
        });
        saveGlobalUiTemplateRuntimeForCharacter();
        chatHistory.value.forEach(msg => {
            if (msg.uiTemplateBlocks) delete msg.uiTemplateBlocks;
        });
        markUiTemplateStatus('idle', '待命');
    };

    const getUiTemplateRuntimeKey = (char = currentCharacter.value) => {
        if (!char?.uuid) return null;
        return getStoryBranchScopeId(char.uuid, activeStoryBranchId.value);
    };

    const saveGlobalUiTemplateRuntimeForCharacter = (char = currentCharacter.value) => {
        const key = getUiTemplateRuntimeKey(char);
        if (!key) return;
        ensureGlobalUiTemplates().forEach(template => {
            if (!template.runtimeByCharacter || typeof template.runtimeByCharacter !== 'object') {
                template.runtimeByCharacter = {};
            }
            template.runtimeByCharacter[key] = {
                variableState: cloneUiObject(template.variableState || template.initialVariableState || {}),
                changeLog: Array.isArray(template.changeLog) ? JSON.parse(JSON.stringify(template.changeLog)) : []
            };
        });
    };

    const loadGlobalUiTemplateRuntimeForCharacter = (char = currentCharacter.value) => {
        const key = getUiTemplateRuntimeKey(char);
        ensureGlobalUiTemplates().forEach(template => {
            const runtime = key && template.runtimeByCharacter ? template.runtimeByCharacter[key] : null;
            template.variableState = cloneUiObject(runtime?.variableState || template.initialVariableState || {});
            template.changeLog = Array.isArray(runtime?.changeLog) ? JSON.parse(JSON.stringify(runtime.changeLog)) : [];
        });
        markUiTemplateStatus('idle', '待命');
    };

    // Mirror of pruneUiTemplateChangesFromTurn's segment filter, but READ-only:
    // extract the changeLog segment (turn >= turnIndex) without touching the live logs.
    const extractUiTemplateTurnSegment = (turnIndex) => {
        if (!Number.isFinite(turnIndex) || turnIndex < 1) return [];
        const segment = [];
        currentUiTemplates.value.forEach(template => {
            (Array.isArray(template.changeLog) ? template.changeLog : [])
                .filter(log => (log.turn || 0) >= turnIndex)
                .forEach(log => segment.push({
                    ...JSON.parse(JSON.stringify(log)),
                    templateId: template.id
                }));
        });
        return segment;
    };

    // Swap a captured changeLog segment back in as a whole (design doc §9):
    // replace the live tail segment (turn >= segmentTurn) with the given one,
    // then rebuild every template's variable state from the resulting logs.
    // When the target candidate carries no captured segment, fallbackTurn strips
    // the live tail instead — "no segment" means "this candidate made no changes".
    const swapUiTemplateTurn = (segment, fallbackTurn = null) => {
        const entries = Array.isArray(segment) ? segment : [];
        const segmentTurns = entries.map(log => Number(log.turn || 0)).filter(Number.isFinite);
        const boundaryTurn = segmentTurns.length ? Math.min(...segmentTurns) : fallbackTurn;
        currentUiTemplates.value.forEach(template => {
            const allLogs = Array.isArray(template.changeLog) ? template.changeLog : [];
            let remainingLogs = boundaryTurn === null || !Number.isFinite(boundaryTurn)
                ? allLogs
                : allLogs.filter(log => (log.turn || 0) < boundaryTurn);
            const templateEntries = entries
                .filter(log => log.templateId === template.id)
                .map(({ templateId: _, ...log }) => log);
            if (templateEntries.length) remainingLogs = [...remainingLogs, ...templateEntries];
            rebuildUiTemplateStateFromLogs(template, remainingLogs, remainingLogs);
            template.changeLog = remainingLogs;
        });
    };

    const copyUiTemplateRuntimeForBranch = (parentScopeId, branchScopeId, forkTurn) => {
        ensureGlobalUiTemplates().forEach(template => {
            if (!template.runtimeByCharacter || typeof template.runtimeByCharacter !== 'object') {
                template.runtimeByCharacter = {};
            }
            const sourceRuntime = template.runtimeByCharacter[parentScopeId] || {
                variableState: template.variableState || template.initialVariableState || {},
                changeLog: Array.isArray(template.changeLog) ? JSON.parse(JSON.stringify(template.changeLog)) : []
            };
            if (Number.isFinite(forkTurn)) {
                const changeLog = Array.isArray(sourceRuntime.changeLog) ? sourceRuntime.changeLog : [];
                template.runtimeByCharacter[branchScopeId] = {
                    variableState: buildUiTemplateStateAtTurn({ ...template, changeLog }, forkTurn),
                    changeLog: cloneForStorage(changeLog.filter(log => Number(log?.turn || 0) <= forkTurn))
                };
            } else {
                template.runtimeByCharacter[branchScopeId] = {
                    variableState: cloneUiObject(sourceRuntime.variableState),
                    changeLog: Array.isArray(sourceRuntime.changeLog)
                        ? JSON.parse(JSON.stringify(sourceRuntime.changeLog))
                        : []
                };
            }
        });
    };

    return {
        attachUiTemplateBlocksToLastAssistant,
        buildUiTemplateStateAtTurn,
        saveGlobalUiTemplateRuntimeForCharacter,
        loadGlobalUiTemplateRuntimeForCharacter,
        resetUiTemplateRuntimeState,
        pruneUiTemplateChangesFromTurn,
        extractUiTemplateTurnSegment,
        swapUiTemplateTurn,
        copyUiTemplateRuntimeForBranch
    };
}
