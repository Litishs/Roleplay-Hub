// useCardOperations — character card operations (Phase 2, roadmap 2.2)
//
// Owns the card CRUD / selection logic previously inlined in app.mjs setup():
// createNewCharacter / editCharacter / saveCharacter, deleteCharacter /
// toggleCharacterFavorite / batch-delete (toggleBatchDeleteMode,
// toggleCharacterSelection, batchDeleteCharacters), the character-card press
// animation handlers, and selectCharacter (character switch: scoped storage,
// chat/branch/worldinfo/memory loading, default regex setup).
//
// Pattern contract (locked by tests/composables-contract.test.mjs):
// - deps-injecting logic factory; app.mjs destructures the returned functions
//   right before parseWorldInfoKeysText (all deps defined by then; every call
//   site is runtime-only).
// - The shared data-load guard `let _isApplyingCharacterScopedData` stays in
//   app.mjs: the moved code flips it through the injected
//   setApplyingCharacterScopedData() bridge instead of the raw binding.
// - The storage handle is injected as getDb() (app.mjs reassigns its `let db`
//   when initDB runs, so a value-captured binding would go stale)

import { generateUUID } from '../modules/utils.mjs';
import { deleteCharacterData } from '../modules/scoped-keys.mjs';
import { SCOPED_KEY_FAMILIES, CHARACTER_KEYS, scopedStorageKey } from '../modules/scoped-keys.mjs';
import { characterCardStorageKey } from '../modules/character-store.mjs';
import { snapshotForRecycle, confirmSnapshot } from '../modules/recycle-snapshot.mjs';
import { prefersReducedMotion } from '../modules/motion-preference.mjs';

export function useCardOperations(deps) {
    const {
        // character state
        characters,
        currentCharacterIndex,
        currentCharacter,
        editingCharacter,
        editorTab,
        showCharacterEditor,
        isBatchDeleteMode,
        selectedCharacterIndices,
        isCharacterFavorite,
        // chat / conversation state
        chatHistory,
        isConversationBusy,
        recentGenerationTimes,
        worldInfo,
        // app shell state / defaults
        currentView,
        showAutoImageGenModal,
        defaultAvatar,
        // storage layer
        getDb,
        initDB,
        saveData,
        scopedKeysStorage,
        persistCharactersNow,
        collectCharacterScopeIds,
        getStoryBranchScopeId,
        // app.mjs orchestration (persistence / confirm / toast / chat view)
        saveChatHistoryNow,
        flushPendingChatHistorySave,
        resetPersistedChatBaseline,
        discardPendingSwipeBase,
        confirmAction,
        showToast,
        scrollChatToBottom,
        resetChatRenderWindow,
        // 2026-12-03 smoothness batch: early-armed push (sheet slides at the
        // tap; see app.mjs beginEarlyPagePush) and the entry preview window.
        // Optional so older fixtures keep working through the fallbacks.
        beginEarlyPagePush,
        abortEarlyPagePush,
        resetChatRenderWindowPreview,
        stopGeneration,
        stopSpeaking,
        waitForConversationIdle,
        // Data-safety P2-D (D3): fire-and-forget media sweep after a
        // deletion success. Optional for the same fixture tolerance.
        schedulePostCleanupMediaSweep,
        // memory pipeline
        loadCharacterMemories,
        abortClassicBatchExtraction,
        abortRollingSummary,
        // ui-template runtime
        abortUiTemplateUpdate,
        normalizeUiTemplate,
        normalizeCharacterUiTemplates,
        loadGlobalUiTemplateRuntimeForCharacter,
        saveGlobalUiTemplateRuntimeForCharacter,
        // character-scoped data-load guard
        finishApplyingCharacterScopedData,
        setApplyingCharacterScopedData,
        // regex / image-gen rules
        normalizeRegexScript,
        combineRegexScriptsForCharacter,
        ensureDefaultUserRegex,
        enforceSpecialRules,
        updateImageGenRegexState,
        isAutoImageGenEnabled,
        // chat / branch / worldinfo loading
        loadStoredChatHistory,
        readStoryBranchesForCharacter,
        applyStoryBranchState,
        getCombinedWorldInfo,
        // status dock: the card-level view preference. Optional so older
        // fixtures keep working.
        preloadCardViewPrefs,
        copyCardViewPrefs,
    } = deps;

        const createNewCharacter = () => {
            editingCharacter.id = undefined;
            editingCharacter.data = {
                name: 'New Character',
                description: '',
                first_mes: 'Hello!',
                avatar: defaultAvatar,
                personality: '',
                mes_example: '',
                uuid: generateUUID(),
                createdAt: Date.now(),
                uiTemplates: []
            };
            editorTab.value = 'basic';
            showCharacterEditor.value = true;
        };

        const editCharacter = (index) => {
            const char = characters.value[index];
            if (!char) {
                console.error('Invalid character index:', index);
                return;
            }
            editingCharacter.id = index;
            editingCharacter.data = JSON.parse(JSON.stringify(char));
            editorTab.value = 'basic';
            showCharacterEditor.value = true;
        };

        const saveCharacter = () => {
            const characterRegexScripts = (editingCharacter.data.regexScripts || [])
                .map(script => normalizeRegexScript({ ...script, scope: 'character' }, 'character'))
                .filter(script => script.scope !== 'global');
            const normalizedCharacterData = {
                ...editingCharacter.data,
                regexScripts: characterRegexScripts,
                uiTemplates: (editingCharacter.data.uiTemplates || []).map(template => normalizeUiTemplate({ ...template, scope: 'character' }))
            };
            delete normalizedCharacterData.scenario;
            if (editingCharacter.id !== undefined) {
                characters.value[editingCharacter.id] = normalizedCharacterData;
            } else {
                characters.value.push(normalizedCharacterData);
            }
            showCharacterEditor.value = false;
            showToast('角色已保存', 'success');
        };

        // Storage-management B4: snapshot the whole character (head record +
        // every scope's chat rows + every family key) BEFORE the authoritative
        // delete runs. A failed snapshot aborts the delete (快照失败 = 不删除).
        const snapshotCardForRecycle = async (char) => {
            const uuid = String(char.uuid);
            const scopeIds = await collectCharacterScopeIds(char);
            const keys = [
                characterCardStorageKey(uuid),
                ...CHARACTER_KEYS.map((key) => scopedStorageKey(key, uuid))
            ];
            for (const scopeId of scopeIds) {
                for (const family of SCOPED_KEY_FAMILIES) keys.push(scopedStorageKey(family, scopeId));
            }
            return snapshotForRecycle({
                kind: 'card',
                title: String(char.name || '未命名角色'),
                head: JSON.stringify(JSON.parse(JSON.stringify(char))),
                scopes: scopeIds,
                keys
            });
        };

        const deleteCharacter = (index) => {
            // Index guard (2026-12-29 device finding): splice(-1, 1) on a
            // failed findIndex would drop the last real character with NO
            // snapshot at all — unrecoverable.
            if (!Number.isInteger(index) || index < 0 || index >= characters.value.length) return;
            confirmAction('确定要删除这个角色吗？将移入回收站，30 天内可恢复。', async () => {
                try {
                    const char = characters.value[index];
                    let capture = null;
                    if (char && char.uuid) {
                        capture = await snapshotCardForRecycle(char);
                        if (!capture.ok) {
                            showToast('无法移入回收站，未删除', 'error');
                            return;
                        }
                        if (!getDb()) await initDB();
                        const scopeIds = await collectCharacterScopeIds(char);
                        // Scoped-key registry (data-safety P2-A): one helper owns
                        // the six families + fragments per scope and the
                        // character-level branches key.
                        await deleteCharacterData(scopedKeysStorage, scopeIds, char.uuid);
                    }

                    characters.value.splice(index, 1);
                    if (currentCharacterIndex.value === index) {
                        currentCharacterIndex.value = -1;
                        chatHistory.value = [];
                        // Data-safety P1 (plan §5.1): with the scope gone, the
                        // diff baseline must be emptied too — a dangling
                        // anchor (deleted scope's ids) is exactly the stale
                        // state that turns saves into upsert-only noise.
                        resetPersistedChatBaseline(null, []);
                    } else if (currentCharacterIndex.value > index) {
                        currentCharacterIndex.value--;
                    }
                    // P2-B (plan §5.4 removal step): reap the card key and the
                    // index entry right away — the deep watcher would do it
                    // debounced, but an eager reap means a kill right after
                    // deletion cannot resurrect the card.
                    await persistCharactersNow();
                    showToast('角色已删除', 'success');
                    // The delete landed: the snapshot becomes a held bin entry
                    // (best-effort; a missed confirm self-heals via expiry).
                    confirmSnapshot(capture && capture.id);
                    // Data-safety P2-D (D3): the deleted character's avatar
                    // just became unreferenced — converge without user action.
                    schedulePostCleanupMediaSweep();
                } catch (err) {
                    console.error('Failed to delete character or associated data:', err);
                    showToast('删除角色失败', 'error');
                }
            });
        };

        const toggleCharacterFavorite = (index) => {
            const char = characters.value[index];
            if (!char) return;

            if (isCharacterFavorite(char)) {
                // omit the favorite stamp via rest destructuring
                const { favoriteAt: _favoriteAt, ...characterData } = char;
                characters.value[index] = characterData;
                showToast('已取消收藏', 'info');
            } else {
                characters.value[index] = {
                    ...char,
                    favoriteAt: Date.now()
                };
                showToast('已收藏角色卡', 'success');
            }
            saveData({ saveMemories: false });
        };

        // Fresh-start copy of an existing card ("开副本"): deep-clones the card
        // definition and enters the copy exactly like a fresh import would.
        // Chats, memory ledger and story branches are all scoped by uuid, so
        // the new uuid is all it takes to start clean — no re-import needed.
        const duplicateCharacter = async (index) => {
            const char = characters.value[index];
            if (!char) return;
            const copy = JSON.parse(JSON.stringify(char));
            copy.uuid = generateUUID();
            copy.createdAt = Date.now();
            delete copy.favoriteAt;
            copy.name = `${char.name || '未命名角色'}·副本`;
            characters.value.push(copy);
            // The copy keeps the source card's view preferences (status dock).
            // Awaited: the switch below reads the copy's preference.
            if (copyCardViewPrefs) await copyCardViewPrefs(char.uuid, copy.uuid);
            // Same flow as importCharacter: land in the copy's chat right away.
            await selectCharacter(characters.value.length - 1, true);
        };

        const toggleBatchDeleteMode = () => {
            isBatchDeleteMode.value = !isBatchDeleteMode.value;
            selectedCharacterIndices.value.clear();
        };

        const toggleCharacterSelection = (index) => {
            if (selectedCharacterIndices.value.has(index)) {
                selectedCharacterIndices.value.delete(index);
            } else {
                selectedCharacterIndices.value.add(index);
            }
        };

        const batchDeleteCharacters = () => {
            if (selectedCharacterIndices.value.size === 0) return;

            confirmAction(`确定要删除选中的 ${selectedCharacterIndices.value.size} 个角色吗？将移入回收站，30 天内可恢复。`, async () => {
                try {
                    const currentUUID = currentCharacter.value ? currentCharacter.value.uuid : null;
                    const indices = Array.from(selectedCharacterIndices.value).sort((a, b) => b - a);

                    // B4: snapshot every character BEFORE anything is mutated —
                    // one failed capture aborts the whole batch.
                    const captures = [];
                    for (const index of indices) {
                        const char = characters.value[index];
                        if (char && char.uuid) {
                            const capture = await snapshotCardForRecycle(char);
                            if (!capture.ok) {
                                showToast('无法移入回收站，未删除', 'error');
                                return;
                            }
                            captures.push(capture);
                        }
                    }

                    for (const index of indices) {
                        const char = characters.value[index];
                        if (char && char.uuid) {
                            if (!getDb()) await initDB();
                            const scopeIds = await collectCharacterScopeIds(char);
                            // Scoped-key registry (data-safety P2-A), same as
                            // the single delete above.
                            await deleteCharacterData(scopedKeysStorage, scopeIds, char.uuid);
                        }
                        characters.value.splice(index, 1);
                    }

                    if (currentUUID) {
                        const newIndex = characters.value.findIndex(c => c.uuid === currentUUID);
                        currentCharacterIndex.value = newIndex;
                        if (newIndex === -1) {
                            chatHistory.value = [];
                            // Data-safety P1 (plan §5.1): same as the single
                            // delete — no open character means no baseline.
                            resetPersistedChatBaseline(null, []);
                        }
                    } else {
                        currentCharacterIndex.value = -1;
                    }

                    // P2-B: same eager reap as the single delete.
                    await persistCharactersNow();
                    showToast('删除成功', 'success');
                    captures.forEach((capture) => confirmSnapshot(capture.id));
                    // Data-safety P2-D (D3): same auto sweep as the single delete.
                    schedulePostCleanupMediaSweep();
                    toggleBatchDeleteMode();
                } catch (err) {
                    console.error('Batch delete failed:', err);
                    showToast('删除失败', 'error');
                }
            });
        };

        // Storage-page entry (storage-management B2): uuid-addressed batch
        // delete that routes through the SAME authoritative body as the
        // roster's own batch flow — the storage page never splices or wipes
        // scopes itself. Selecting by uuid replaces the selection set, the
        // confirm + deletion + reap + sweep are batchDeleteCharacters's.
        const deleteCharactersByUuids = (uuids) => {
            const wanted = new Set((uuids || []).map((id) => String(id)));
            const indices = characters.value
                .map((char, index) => (char && char.uuid && wanted.has(String(char.uuid)) ? index : -1))
                .filter((index) => index >= 0);
            if (!indices.length) return false;
            selectedCharacterIndices.value = new Set(indices);
            batchDeleteCharacters();
            return true;
        };

        // Storage-page entry (storage-management B3): a recycled card goes
        // back into the roster through the same single-writer path as every
        // other roster change — the native restore has already put the chat
        // rows and kv family keys back, so pushing the head record and
        // persisting rebuilds the index. Returns false when a card with the
        // same uuid is already live (the page keeps the bin entry in that
        // case).
        const restoreCharacterCard = async (plainCard) => {
            if (!plainCard || !plainCard.uuid) return false;
            const uuid = String(plainCard.uuid);
            if (characters.value.some((char) => char && String(char.uuid) === uuid)) return false;
            characters.value.push(plainCard);
            await persistCharactersNow();
            return true;
        };

        // 角色卡按压动画（同步上游 main 热修）：pointerdown 缩小、松开回弹
        const characterCardPressStates = new WeakMap();
        const beginCharacterCardPress = (event) => {
            // Motion plan P0: the press/release scale pulse is decorative —
            // skip it entirely for reduced-motion users.
            if (prefersReducedMotion()) return;
            const card = event.currentTarget;
            const previousState = characterCardPressStates.get(card);
            if (previousState?.timer) clearTimeout(previousState.timer);
            card.classList.remove('is-card-releasing');
            card.classList.add('is-card-pressing');
            characterCardPressStates.set(card, { startedAt: performance.now(), releasing: false, timer: null });
        };
        const endCharacterCardPress = (event) => {
            const card = event.currentTarget;
            const state = characterCardPressStates.get(card);
            if (!state || state.releasing) return;
            state.releasing = true;
            state.timer = setTimeout(() => {
                card.classList.remove('is-card-pressing');
                card.classList.add('is-card-releasing');
                state.timer = setTimeout(() => {
                    card.classList.remove('is-card-releasing');
                    characterCardPressStates.delete(card);
                }, 180);
            }, Math.max(0, 120 - (performance.now() - state.startedAt)));
        };

        const selectCharacter = async (index, isNewImport = false) => {
            // Same-scope re-entry fast path (2026-12-18): tapping the
            // ALREADY-active conversation — the mobile flow of backing out
            // mid-generation, then tapping the row again to peek — must not
            // run the scope-switch machinery below. The busy guard would
            // stop a stream the user never asked to stop, and the storage
            // reload would swap the chatHistory array under the live
            // streaming pipeline. For the active scope the in-memory state
            // is the source of truth, so the re-entry only needs the view
            // flip: the currentView watcher marks the conversation read,
            // replays the bubble reveal, and while a generation runs it
            // downgrades the transition to 'none' (a running generation
            // must never see the chat root node move — red line). uuid (the
            // storage scope key) decides identity: the roster index is
            // positional and shifts on create/delete.
            const targetChar = characters.value[index];
            if (!isNewImport && targetChar?.uuid && targetChar.uuid === currentCharacter.value?.uuid) {
                currentView.value = 'chat';
                await scrollChatToBottom();
                return;
            }
            if (isConversationBusy.value) {
                stopGeneration();
                const stopped = await waitForConversationIdle();
                await saveChatHistoryNow();
                if (!stopped) {
                    showToast('正在停止生成，请稍后再切换角色卡', 'warning');
                    return;
                }
                // Make the silent interruption observable (2026-12-18 device
                // feedback): the switch cut a live generation with zero
                // feedback, which read as "nothing happened" next to the
                // same-card re-entry path that keeps the stream alive. The
                // partial reply stays saved under the previous card's scope.
                showToast(`已中断「${currentCharacter.value?.name || '原卡'}」的生成`, 'info');
            }
            await flushPendingChatHistorySave();
            abortUiTemplateUpdate();
            stopSpeaking();
            // Swipe pending state is bound to the current last floor; switching characters
            // abandons any unfinished merge (design doc §6.3).
            discardPendingSwipeBase?.();
            const previousCharacterIndex = currentCharacterIndex.value;
            const previousCharacter = currentCharacter.value;
            if (previousCharacterIndex !== index) {
                abortClassicBatchExtraction();
                abortRollingSummary();
            }
            const char = characters.value[index];
            if (!char) {
                showToast('角色不存在，无法读取聊天记录', 'error');
                return;
            }

            // Arm the push NOW (2026-12-03 device finding: tap->sheet-start
            // was the full load latency, 915ms on a 90-floor conversation).
            // The empty sheet slides within a frame of the tap; the loads
            // below run underneath it. The navigation can still abort (read
            // failure) - the catch retracts the sheet.
            beginEarlyPagePush?.('chat');

            let loadedChatHistory;
            let loadedBranchState;
            let initialBranchScopeId = null;
            // Status dock: the card's view preference is read alongside the
            // chat, so the dock state is known before the log renders.
            const viewPrefsReady = preloadCardViewPrefs ? preloadCardViewPrefs(char) : null;
            try {
                if (!char.uuid) {
                    char.uuid = generateUUID();
                    if (!getDb()) await initDB();
                    // P2-B: the uuid backfill persists the one touched card
                    // (the old path rewrote the whole roster blob).
                    await persistCharactersNow();
                }
                loadedBranchState = await readStoryBranchesForCharacter(char);
                initialBranchScopeId = getStoryBranchScopeId(char.uuid, loadedBranchState.activeBranchId);
                loadedChatHistory = await loadStoredChatHistory(char, index, initialBranchScopeId);
                if (viewPrefsReady) await viewPrefsReady;
            } catch (error) {
                abortEarlyPagePush?.();
                console.error('Error loading chat history:', error);
                showToast('聊天记录读取失败，已保留当前会话且不会覆盖原记录，请稍后重试', 'error', 5000);
                return;
            }

            setApplyingCharacterScopedData(true);
            if (previousCharacterIndex !== -1 && previousCharacterIndex !== index) {
                saveGlobalUiTemplateRuntimeForCharacter(previousCharacter);
            }
            applyStoryBranchState(loadedBranchState);
            currentCharacterIndex.value = index;
            resetChatRenderWindow();
            normalizeCharacterUiTemplates(char);
            if (previousCharacterIndex !== index) {
                loadGlobalUiTemplateRuntimeForCharacter(char);
            }
            chatHistory.value = loadedChatHistory;
            // Entry preview: render the tail floors only; resetChatRenderWindow
            // (full window) stays the fallback for callers without the preview.
            (resetChatRenderWindowPreview || resetChatRenderWindow)();

            // Load Character Specific Data
            worldInfo.value = getCombinedWorldInfo(char);

            combineRegexScriptsForCharacter(char);
            finishApplyingCharacterScopedData();

            if (char.recentGenerationTimes) {
                recentGenerationTimes.value = JSON.parse(JSON.stringify(char.recentGenerationTimes));
            } else {
                recentGenerationTimes.value = [];
            }

            ensureDefaultUserRegex();

            // Enforce special rules (Nai画图正则 & 自动生图)
            enforceSpecialRules();

            // Sync image style rules
            if (isAutoImageGenEnabled.value) {
                const messages = updateImageGenRegexState({ enableRegex: true });
                if (messages && messages.length > 0) {
                    showToast('已同步生图风格：' + messages.join('，'), 'success');
                }
            }

            // Memories load past the view switch (2026-12-03): their native
            // reads used to sit inside the tap->slide dead zone. The
            // synchronous clear at the head of loadCharacterMemories runs at
            // this call site, so a send in the load window can never inject
            // the previous conversation's memories.
            currentView.value = 'chat';
            await scrollChatToBottom();
            loadCharacterMemories(initialBranchScopeId).catch((error) => {
                console.error('Background memory load failed:', error);
            });
            showToast(`已切换到角色: ${char.name}`, 'success');

            // 弹出自动生图询问 (仅在导入新卡时)
            if (isNewImport) {
                showAutoImageGenModal.value = true;
            }

            saveData(); // Save the switch immediately
        };

    return {
        createNewCharacter, editCharacter, saveCharacter,
        deleteCharacter, toggleCharacterFavorite, toggleBatchDeleteMode,
        toggleCharacterSelection, batchDeleteCharacters,
        deleteCharactersByUuids, restoreCharacterCard,
        duplicateCharacter,
        beginCharacterCardPress, endCharacterCardPress, selectCharacter
    };
}
