// useDataLoader — startup data load / migration (Phase 3.0, roadmap 3.0)
//
// Owns loadData, previously inlined in app.mjs setup(): opens the database
// and restores characters (with the UUID/createdAt/scenario/UI-template/
// worldinfo/regex migrations), settings (legacy apiProviderId resolution,
// font family migration), presets, regex scripts, world info, global UI
// templates, active tools, user + profiles, memory settings and token usage
// history. The moved code is byte-identical to the app.mjs original except
// for the failure guard: _dataLoadFailed stays in the app.mjs binding
// (saveData reads it) and is flipped through setDataLoadFailed — same
// shared-guard bridge pattern as useCardOperations.setApplyingCharacterScopedData.
//
// Pattern contract (deps-injecting logic factory, see useMessageSender.mjs):
// - app.mjs destructures { loadData } right after normalizeCharacterUiTemplates
//   (the last dep definition; the original loadData declaration site sat
//   before several normalize helpers). loadData itself is only invoked from
//   onMounted, so the late wiring is safe.
// - generateUUID comes from utils.mjs (module import); everything else is a dep.
// Contract locks: tests/composables-contract.test.mjs.

import { generateUUID } from '../modules/utils.mjs';
import { migrateDetailLevel } from '../modules/memory-detail-levels.mjs';
import { MODEL_POOL_VERSION, migrateToModelPool, migrateAddedProviders } from '../modules/model-pool.mjs';

export function useDataLoader(deps) {
    const {
        // storage layer
        initDB,
        getStoredValue,
        getStoredMany,
        characterCardStorageKey,
        characterStore,
        // (getScopedStoredValue/setScopedStoredValue/deleteScopedStoredValue
        // left the deps list with the fire-and-forget chat copy — legacy
        // migration now lives in loadStoredChatHistory; setStoredValue left
        // with the P2-B per-row persistence — characters write back through
        // the characterStore single writer)
        // domain state
        characters,
        settings,
        presets,
        presetGroups,
        presetDefinitionsVersionApplied,
        deletedDefaultPresetNames,
        presetDefinitionsV2VersionApplied,
        deletedDefaultV2PresetNames,
        globalRegexScripts,
        regexScripts,
        globalWorldInfo,
        worldInfo,
        worldInfoSettings,
        globalUiTemplates,
        activeTools,
        user,
        userProfiles,
        activeProfileId,
        lastActiveCharacterId,
        memorySettings,
        tokenUsageHistory,
        // settings / provider constants + resolvers
        DEFAULT_API_PROVIDER_ID,
        MAX_CONTEXT_SIZE,
        imageModelOptions,
        imageSizeOptions,
        getApiProviderByUrl,
        apiProviderOptions,
        isValidChatProviderId,
        normalizeApiProviderSettings,
        normalizeFontFamily,
        applyFontFamily,
        syncChatModelFromPresets,
        normalizeActiveToolAggressivenessSettings,
        // normalizers
        normalizePreset,
        normalizeRegexScript,
        normalizeWorldInfoEntry,
        normalizeUiTemplate,
        normalizeActiveTools,
        normalizeCharacterUiTemplates,
        normalizeMemorySettings,
        // shared guard bridge + toast
        setDataLoadFailed,
        showToast,
        // Data-safety P2-E: the startup batch adoption pass (numeric scope
        // retirement). Bound by app.mjs; must never fail the load.
        runLegacyBatchAdoption
    } = deps;

    // Shared per-card startup normalizer (uuid / createdAt / scenario /
    // worldinfo / regex / UI templates). Mutates the card in place, returns
    // whether anything changed. Used by both load branches so normalization
    // always precedes the first per-row write (plan §5.3: one landing).
    const normalizeLoadedCharacter = (char, index, total) => {
        let migrated = false;
        if (!char.uuid) {
            // Data-safety root-fix (2026-12-08): the old fire-and-forget
            // index→uuid chat copy lived here. It could strand data forever —
            // the uuid was persisted before the un-awaited copy finished, so
            // a crash in between gated this branch out forever with an empty
            // uuid-scope chat. Legacy migration now lives in
            // loadStoredChatHistory (migration-on-read): awaited, idempotent,
            // retried every launch until it lands. Numeric rows are kept as a
            // backup after the copy. D10: a uuid assigned during migration
            // also pairs with 3ff22ad — the fresh uuid scope is empty, so the
            // first entry into the character deterministically adopts the
            // legacy numeric chat rows.
            char.uuid = generateUUID();
            migrated = true;
        }
        if (!char.createdAt) {
            // Use a slightly offset timestamp based on index to preserve some order for old cards
            char.createdAt = Date.now() - (total - index) * 1000;
            migrated = true;
        }
        if (Object.prototype.hasOwnProperty.call(char, 'scenario')) {
            delete char.scenario;
            migrated = true;
        }
        if (Array.isArray(char.worldInfo)) {
            char.worldInfo = char.worldInfo.map(normalizeWorldInfoEntry).filter(entry => entry.scope !== 'global');
        }
        if (Array.isArray(char.regexScripts)) {
            char.regexScripts = char.regexScripts.map(script => normalizeRegexScript(script, 'character')).filter(script => script.scope !== 'global');
        }
        normalizeCharacterUiTemplates(char);
        return migrated;
    };

    const loadData = async () => {
        try {
                await initDB();

                // Phase 4.3 startup optimization: all storage reads are
                // independent (literal keys, no read depends on another read's
                // result), so they are issued as one parallel batch instead of
                // ~19 sequential IndexedDB round-trips. The synchronous
                // processing below keeps the original sequential order and is
                // semantically identical to the previous per-key awaits.
                // P2-B: the character roster is keyed by the index — the
                // legacy rp_hub_characters blob is only read on the
                // migration/fresh-install branch below, never on steady state.
                const [
                    savedCharIndex,
                    savedSettings,
                    savedPresets,
                    savedPresetGroups,
                    savedPresetVersion,
                    savedDeletedDefaultPresets,
                    savedPresetV2Version,
                    savedDeletedDefaultV2Presets,
                    savedGlobalRegex,
                    savedRegex,
                    savedGlobalWI,
                    savedWI,
                    savedGlobalUiTemplates,
                    savedActiveTools,
                    savedWISettings,
                    savedUser,
                    savedProfiles,
                    savedActiveId,
                    lastCharIndex,
                    savedMemorySettings,
                    savedTokenUsageHistory
                ] = await Promise.all([
                    getStoredValue('character_index'),
                    getStoredValue('settings'),
                    getStoredValue('presets'),
                    getStoredValue('preset_groups'),
                    getStoredValue('preset_definitions_version'),
                    getStoredValue('deleted_default_presets'),
                    getStoredValue('preset_definitions_v2_version'),
                    getStoredValue('deleted_default_v2_presets'),
                    getStoredValue('global_regex'),
                    getStoredValue('regex'),
                    getStoredValue('global_worldinfo'),
                    getStoredValue('worldinfo'),
                    getStoredValue('global_ui_templates'),
                    getStoredValue('active_tools'),
                    getStoredValue('worldinfo_settings'),
                    getStoredValue('user'),
                    getStoredValue('user_profiles'),
                    getStoredValue('active_profile_id'),
                    getStoredValue('last_active_char'),
                    getStoredValue('memory_settings'),
                    getStoredValue('token_usage_history')
                ]);

                // Load from DB — per-row characters (data-safety P2-B, plan §5.3).
                //   index present   → one batched bridge read for every card
                //                     key; a missing or corrupt card journals
                //                     card_missing (uuid length only — zero
                //                     plaintext) and is skipped: the blast
                //                     radius is one card, not the roster.
                //   index missing,
                //   legacy blob in  → one-shot migration: cards normalized
                //                     FIRST, then every card key + the index
                //                     land in one atomic transaction; the
                //                     journal notes legacy_characters_migrated;
                //                     the blob is then DELETED (P2-E turned
                //                     D9's freeze into the deletion endpoint —
                //                     the per-row keys + index are the only
                //                     roster storage; a v2 backup re-runs the
                //                     migration on launch).
                //                     Interrupted runs re-run idempotently
                //                     (CONFLICT_REPLACE) while the index is
                //                     still missing.
                //   index missing,
                //   no blob         → fresh install: empty index; the legacy
                //                     blob is never touched.
                let normalizationDirty = false;
                if (Array.isArray(savedCharIndex)) {
                    const cardKeys = savedCharIndex
                        .filter(entry => entry && entry.uuid)
                        .map(entry => characterCardStorageKey(String(entry.uuid)));
                    const results = await getStoredMany(cardKeys);
                    const loadedCards = [];
                    for (const result of results) {
                        if (result.error || result.value === undefined) {
                            globalThis.RPHRequestDiagnostics?.logStorageEvent?.('card_missing', { keyChars: result.key.length });
                            continue;
                        }
                        loadedCards.push(result.value);
                    }
                    characters.value = loadedCards.filter(char => char).map((char, index) => {
                        if (normalizeLoadedCharacter(char, index, loadedCards.length)) normalizationDirty = true;
                        return char;
                    });
                    // The loaded cards ARE the persisted state — seed the
                    // dirty-detection baseline from them.
                    characterStore.rebuildBaseline();
                } else if (savedCharIndex === undefined) {
                    const legacyChars = await getStoredValue('characters');
                    if (Array.isArray(legacyChars)) {
                        characters.value = legacyChars.filter(char => char).map((char, index) => {
                            if (normalizeLoadedCharacter(char, index, legacyChars.length)) normalizationDirty = true;
                            return char;
                        });
                        // Normalization happened before the write — one
                        // landing, no separate writeback needed.
                        normalizationDirty = false;
                        await characterStore.migrateLegacyCharacters(characters.value);
                    } else if (legacyChars === undefined || legacyChars === null) {
                        // Absent or degenerate (JSON null) blob — the old
                        // `if (savedChars)` treated both as "no roster".
                        await characterStore.writeEmptyIndex();
                        characters.value = [];
                    } else {
                        throw new Error('[loadData] legacy characters blob is not an array');
                    }
                }
                // Load-time normalization writeback (old write site 5) now
                // rides the single writer: only the touched cards land. On
                // the migration path the normalized cards were already
                // written above, so nothing is dirty here.
                if (normalizationDirty) {
                    await characterStore.persistCharactersNow();
                }

                if (savedSettings) {
                    Object.keys(savedSettings).forEach(key => {
                        if (Object.prototype.hasOwnProperty.call(settings, key)) {
                            settings[key] = savedSettings[key];
                        }
                    });
                    if (!Object.prototype.hasOwnProperty.call(savedSettings, 'apiProviderId')) {
                        const legacyProvider = getApiProviderByUrl(savedSettings.apiUrl);
                        settings.apiProviderId = legacyProvider?.id || (savedSettings.apiUrl ? 'custom' : DEFAULT_API_PROVIDER_ID);
                        if (!legacyProvider && savedSettings.apiUrl) settings.customApiUrl = savedSettings.apiUrl;
                    }
                    normalizeApiProviderSettings();
                } else {
                    normalizeApiProviderSettings();
                }
                // Capacity upgrade banner (plan v2 §七, 2026-12-29 device
                // finding): the key-copy above only carries keys that still
                // exist in the defaults, so the legacy budget fields and
                // their manual flags never reach the reactive — the banner's
                // own field-presence check therefore classified EVERY
                // upgrading install as fresh. Surface just the two facts the
                // banner needs; the original fields stay in storage unread.
                if (savedSettings && (savedSettings.contextTokenBudget !== undefined
                    || savedSettings.worldInfoTokenBudget !== undefined)) {
                    settings.contextCapacityLegacyInstall = true;
                    settings.contextCapacityLegacyManual = savedSettings.contextTokenBudgetManual === true
                        || savedSettings.worldInfoTokenBudgetManual === true;
                }
                if ((!savedSettings || Number(savedSettings.fontFamilyVersion || 0) < 4) && settings.fontFamily === 'serif') {
                    settings.fontFamily = 'modern';
                }
                // One-time migration (2026-12-26): the three chat slots became
                // the model pool and the hidden-providers list became the
                // added-providers list. The slot fields are gone from the
                // settings defaults, so the key-copy above never brings them
                // over — they are read straight off the saved blob instead.
                // API connection data (urls / keys / provider ids) is
                // untouched; memory settings are not merged into the reactive
                // yet at this point, so the saved blob is passed as well.
                if (Number(settings.modelPoolVersion || 0) < MODEL_POOL_VERSION) {
                    const legacy = { ...settings, ...(savedSettings || {}) };
                    migrateToModelPool(legacy, savedMemorySettings, isValidChatProviderId);
                    // The added-providers list did not exist before the pool.
                    // What the reactive holds at this point is the default
                    // list plus the browsed provider normalizeApiProviderSettings()
                    // pushed a moment ago — never a migrated list — so the
                    // migration only starts from a list the saved blob itself
                    // carries. (2026-12-27: handing it the live list made the
                    // migration skip, and an upgrade kept no provider but the
                    // browsed one.)
                    if (!savedSettings || !Array.isArray(savedSettings.addedApiProviders)) legacy.addedApiProviders = undefined;
                    migrateAddedProviders(legacy, savedMemorySettings, apiProviderOptions.map(provider => provider.id));
                    settings.modelPool = legacy.modelPool;
                    settings.visionModelProvider = legacy.visionModelProvider;
                    settings.addedApiProviders = legacy.addedApiProviders;
                    settings.modelPoolVersion = MODEL_POOL_VERSION;
                }
                // The on-device neural TTS engine was removed (2026-09-06, see
                // documents/TTS云端API引擎方案.md). Builds saved with the old
                // engine selection fall back to the system voice.
                if (settings.ttsService === 'local') settings.ttsService = 'system';
                settings.fontFamily = normalizeFontFamily(settings.fontFamily);
                // Image-gen settings normalization (upstream STA1N parity):
                // unknown 生图版本 falls back to V4.5; legacy composite sizes
                // (2K竖图 / 4K方图 …) collapse to 竖图/横图/方图; count clamps to 2..8.
                if (!imageModelOptions.some(option => option.value === settings.imageModel)) {
                    settings.imageModel = imageModelOptions[0].value;
                }
                if (!imageSizeOptions.some(option => option.value === settings.imageSize)) {
                    const legacySize = String(settings.imageSize || '');
                    settings.imageSize = legacySize.includes('横') ? '横图' : legacySize.includes('方') ? '方图' : '竖图';
                }
                settings.imageGenCount = Math.min(8, Math.max(2, Math.round(Number(settings.imageGenCount) || 2)));
                settings.fontFamilyVersion = 4;
                applyFontFamily(settings.fontFamily);
                delete settings.renderLayerLimit;
                settings.contextSize = MAX_CONTEXT_SIZE;
                settings.stream = true;
                normalizeActiveToolAggressivenessSettings();
                syncChatModelFromPresets();

                if (savedPresets) presets.value = savedPresets.map(normalizePreset);

                if (Array.isArray(savedPresetGroups) && savedPresetGroups.length > 0) {
                    presetGroups.value = savedPresetGroups
                        .filter(g => g && typeof g.id === 'string' && g.id)
                        .map(g => ({
                            id: g.id,
                            name: g.name || (g.id === 'default' ? '默认预设1' : g.id === 'default2' ? '默认预设2' : g.id),
                            builtin: (g.id === 'default' || g.id === 'default2') ? true : !!g.builtin,
                            enabled: (g.id === 'default' || g.id === 'default2') ? (g.enabled !== false) : (g.enabled === true)
                        }));
                }

                if (typeof savedPresetVersion === 'number') {
                    presetDefinitionsVersionApplied.value = savedPresetVersion;
                }

                if (Array.isArray(savedDeletedDefaultPresets)) {
                    deletedDefaultPresetNames.value = savedDeletedDefaultPresets.filter(name => typeof name === 'string');
                }

                if (typeof savedPresetV2Version === 'number') {
                    presetDefinitionsV2VersionApplied.value = savedPresetV2Version;
                }

                if (Array.isArray(savedDeletedDefaultV2Presets)) {
                    deletedDefaultV2PresetNames.value = savedDeletedDefaultV2Presets.filter(name => typeof name === 'string');
                }

                if (savedGlobalRegex) globalRegexScripts.value = savedGlobalRegex.map(script => normalizeRegexScript(script, 'global'));

                if (savedGlobalRegex) {
                    regexScripts.value = JSON.parse(JSON.stringify(globalRegexScripts.value)).map(script => normalizeRegexScript(script, 'global'));
                } else if (savedRegex) {
                    regexScripts.value = savedRegex.map(script => normalizeRegexScript(script, 'character'));
                }

                if (savedGlobalWI) globalWorldInfo.value = savedGlobalWI.map(entry => normalizeWorldInfoEntry({ ...entry, scope: 'global' }));

                if (savedGlobalWI) {
                    worldInfo.value = JSON.parse(JSON.stringify(globalWorldInfo.value)).map(entry => normalizeWorldInfoEntry({ ...entry, scope: 'global' }));
                } else if (savedWI) {
                    worldInfo.value = savedWI.map(normalizeWorldInfoEntry);
                }

                if (savedGlobalUiTemplates) globalUiTemplates.value = savedGlobalUiTemplates.map(template => normalizeUiTemplate({ ...template, scope: 'global' }));

                normalizeActiveTools(savedActiveTools || activeTools.value);

                if (savedWISettings) {
                    // All four knobs persist (the M3 sticky/recursion sliders
                    // included) — a partial list would let the reactive
                    // defaults silently overwrite the user's saved values on
                    // every boot (found on-device 2026-12-16).
                    ['scanDepth', 'maxDepth', 'stickyTurns', 'recursionDepth'].forEach(key => {
                        if (savedWISettings[key] !== undefined) worldInfoSettings[key] = savedWISettings[key];
                    });
                }

                // const savedRecentTimes = await getStoredValue('recent_times'); // Deprecated
                // if (savedRecentTimes) recentGenerationTimes.value = savedRecentTimes;

                if (savedUser) Object.assign(user, savedUser);
                if (!user.uuid) user.uuid = generateUUID(); // Ensure UUID

                if (savedProfiles && savedProfiles.length > 0) {
                    userProfiles.value = savedProfiles;
                    activeProfileId.value = savedActiveId || savedProfiles[0].uuid;
                    const activeProfile = userProfiles.value.find(p => p.uuid === activeProfileId.value);
                    if (activeProfile) {
                        Object.assign(user, activeProfile);
                        if (!user.uuid) user.uuid = activeProfileId.value;
                    }
                } else {
                    // Migrate single user to profiles
                    const firstProfile = JSON.parse(JSON.stringify(user));
                    if (!firstProfile.uuid) firstProfile.uuid = generateUUID();
                    user.uuid = firstProfile.uuid;
                    userProfiles.value = [firstProfile];
                    activeProfileId.value = firstProfile.uuid;
                }

                // Load Last Active Character Index
                if (lastCharIndex !== undefined) {
                    lastActiveCharacterId.value = lastCharIndex;
                }

                // Load Memory Settings
                if (savedMemorySettings) Object.assign(memorySettings, savedMemorySettings);
                normalizeMemorySettings();
                // M5-C1: one-time, idempotent tier migration — a legacy blob
                // (no version marker) snaps onto the nearest tier and writes
                // the marker; already-migrated blobs pass through untouched.
                migrateDetailLevel(memorySettings);

                if (Array.isArray(savedTokenUsageHistory)) {
                    tokenUsageHistory.value = savedTokenUsageHistory
                        .filter(record => record && typeof record === 'object')
                        .map(record => ({
                            ...record,
                            cacheWriteTokens: Number.isFinite(record.cacheWriteTokens) ? record.cacheWriteTokens : 0
                        }))
                        .sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
                }

                // Data-safety P2-E (D14): batch-adopt the pre-uuid numeric
                // chat scopes and purge their memory shards — AFTER the P2-B
                // migration above, BEFORE the session starts writing. The
                // pass is idempotent (uuid-scope gate), deletion is separated
                // from adoption (red line ④), and 3ff22ad's migration-on-read
                // stays untouched as the per-character safety net. A throw
                // here must not fail the load: journal-and-retry-next-launch.
                if (runLegacyBatchAdoption) {
                    await runLegacyBatchAdoption().catch(error => {
                        console.error('[loadData] legacy batch adoption failed:', error);
                        globalThis.RPHRequestDiagnostics?.logStorageEvent?.('legacy_adopt_failed', { error });
                    });
                }

            } catch (e) {
                console.error('Failed to load saved data', e);
                setDataLoadFailed(true); // 阻止后续 saveData 用默认空值覆盖存储中的数据
                showToast('读取本地数据失败，已停止自动保存，请勿清除数据', 'error', 5000);
            }
    };

    return { loadData };
}
