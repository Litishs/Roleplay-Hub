// useSettingsState — user persona + app settings state (Phase 2, roadmap 2.1)
//
// Owns every settings-domain state declaration previously inlined in app.mjs
// setup(): the user persona reactive + profile list, the central `settings`
// reactive (API/model/context/token-budget/display/image/TTS defaults),
// context token budget constants, theme/font normalization and resolution
// helpers, settings UI option constants, and the settings panel accordion
// state.
//
// Pattern contract (locked by tests/composables-contract.test.mjs):
// - The composable creates state and returns it; it holds NO business logic
//   (theme/font DOM application, profile CRUD, persistence stay in app.mjs).
// - app.mjs calls this composable exactly once per setup() and destructures
//   the returned properties at the original declaration sites, so every
//   identifier keeps its previous name and the provide("appContext") ctx
//   contract is unchanged.
// - DEFAULT_API_PROVIDER_ID / DEFAULT_API_CONFIG live here because the
//   `settings` reactive needs them at construction; the API config domain
//   destructures them from this composable at its original declaration site.
// - Token estimation utilities (estimateTokens/estimateMessagesTokens) and
//   the API key editing helpers stay in app.mjs until their own roadmap step.

import { ref, reactive, computed } from 'vue';
import { RPHRuntimePolicy } from '../modules/runtime-policy.mjs';
import { resolveAutoContextBudget, deriveWorldInfoBudget } from '../modules/model-context-window.mjs';

// ApiConfig 两张设置卡（聊天参数 / 生图设置）的「恢复默认」按钮与 settings
// 初始值共用的默认值单一来源。冻结防止意外写入污染默认值。
// 注意：imageGenKey（生图密钥）刻意不在 IMAGE_GEN_CARD_DEFAULTS 里——密钥是
// 凭据而非偏好，恢复默认不应清掉它。
const REQUEST_TIMEOUT_LIMITS = RPHRuntimePolicy.limits.requestTimeout;
export const CHAT_PARAMS_CARD_DEFAULTS = Object.freeze({
    temperature: 1.0,
    maxOutputTokens: 4096,
    requestFirstByteTimeout: REQUEST_TIMEOUT_LIMITS.firstByteMs / 1000,
    requestFirstTokenTimeout: REQUEST_TIMEOUT_LIMITS.firstTokenMs / 1000,
    requestStreamIdleTimeout: REQUEST_TIMEOUT_LIMITS.streamIdleMs / 1000,
    requestTotalTimeout: REQUEST_TIMEOUT_LIMITS.totalMs / 1000
});
export const IMAGE_GEN_CARD_DEFAULTS = Object.freeze({
    imageModel: 'nai-diffusion-4-5-full',   // 生图版本（NAI model id，-1/-5 为每次生成扣点）
    imageStyle: 'vertical',
    customImageArtists: '',
    imageSize: '竖图',
    imageGenCount: 2
});

// 余额守卫（2026-11-25）：默认 off——余额缓存必然滞后（充值/多端共用后本地仍是
// 旧值），默认拦截会让用户「莫名其妙发不出去」。用户显式开启后才提醒/拦截。
// 'off' = 不提醒不拦截；'warn' = 低于 warnBelow 提醒；'block' = 再低于 blockBelow 拦截。
export const BALANCE_GUARD_MODES = Object.freeze(['off', 'warn', 'block']);
export const BALANCE_GUARD_CARD_DEFAULTS = Object.freeze({
    balanceGuardMode: 'off',
    balanceWarnBelow: 10,
    balanceBlockBelow: 2
});

export function useSettingsState() {
    // --- User persona + profiles ---
    const user = reactive({
        name: '请前往设置自定义你的名称',
        description: '',
        avatar: '',
        person: 'second', //记录人称偏好：second 或 third
    });
    const userProfiles = ref([]);
    const activeProfileId = ref(null);
    const showProfileDropdown = ref(false);

    // --- Context size constants ---
    const MAX_CONTEXT_SIZE = 1000000;
    const CONTEXT_TOKEN_BUDGET_DEFAULT = 26000;
    const CONTEXT_TOKEN_BUDGET_MIN = 8000;
    const CONTEXT_TOKEN_BUDGET_MAX = 64000;

    // --- Default API configuration (consumed by settings defaults) ---
    const DEFAULT_API_PROVIDER_ID = 'sta1n';
    const DEFAULT_API_CONFIG = {
        apiUrl: 'https://cdn.sta1n.cn/v1',
        apiKey: '',
        model: '' // Default selected
    };

    // --- Central settings ---
    const settings = reactive({
        apiUrl: DEFAULT_API_CONFIG.apiUrl,
        apiKey: DEFAULT_API_CONFIG.apiKey,
        apiProviderId: DEFAULT_API_PROVIDER_ID,
        apiProviderKeys: {},
        customApiUrl: '',
        // 2026-12-01: user-added custom providers ({ id, name, apiUrl }); the
        // legacy customApiUrl2 slot migrates into this list on first load.
        customApiProviders: [],
        // Long-press menu (2026-12-01): display-name overrides for built-in
        // providers (id -> name).
        apiProviderNameOverrides: {},
        // 2026-12-26: built-in ids the user added through 「添加供应商」;
        // the provider list only shows these plus the custom ones.
        addedApiProviders: [],
        customApiUrl2: '',
        model: DEFAULT_API_CONFIG.model,
        contextSize: MAX_CONTEXT_SIZE,
        contextTokenBudget: CONTEXT_TOKEN_BUDGET_DEFAULT,
        // M5-D1: model-window auto budget. The manual flag flips on when the
        // user drags the budget slider (exiting auto mode); the cache records
        // what each provider's /models payload reported ("providerId|model").
        contextTokenBudgetManual: false,
        modelContextWindows: {},
        // M5-D2: per-provider zero-hit streaks drive the auto tier downgrade
        // (ruling 4: enabled by default; providers without usage numbers
        // never trigger).
        cacheAdaptiveState: { streakByProvider: {}, lastNoticeAt: 0, enabled: true },
        maxOutputTokens: CHAT_PARAMS_CARD_DEFAULTS.maxOutputTokens,
        worldInfoTokenBudget: 4000,     // 世界书 token 预算（0=不限）
        // M5-C2: the WI budget rides the same auto family as the context
        // budget — 15% of the effective context budget while the user has
        // not dragged the slider.
        worldInfoTokenBudgetManual: false,
        chatProviderId: '',             // 聊天供应商，空=回退设置页当前浏览的供应商
        visionModel: '',                // 识图模型：用户发送图片时调用它生成图片描述
        visionModelProvider: '',        // 识图模型绑定的供应商；'' = 旧数据，回退聊天供应商
        temperature: CHAT_PARAMS_CARD_DEFAULTS.temperature,
        reasoningEffort: '',            // inline panel: '', none, low, medium, high, max
        autoFetchModels: true,
        stream: true,
        // 余额显示与阈值守卫（2026-11-25）。query 开关控制是否去供应商查余额，
        // guard 开关控制查到的余额是否参与发送前判断；两者独立。
        providerBalanceQueryEnabled: true,
        balanceGuardMode: BALANCE_GUARD_CARD_DEFAULTS.balanceGuardMode,
        balanceWarnBelow: BALANCE_GUARD_CARD_DEFAULTS.balanceWarnBelow,
        balanceBlockBelow: BALANCE_GUARD_CARD_DEFAULTS.balanceBlockBelow,
        // 网络超时（秒）：guard 实际使用前经 runtime-policy.resolveRequestTimeouts
        // clamp 在 [10, 1800] 区间，非法/缺失回退默认值，所以这里不需要 normalize。
        requestFirstByteTimeout: CHAT_PARAMS_CARD_DEFAULTS.requestFirstByteTimeout,    // 等待服务器响应头
        requestFirstTokenTimeout: CHAT_PARAMS_CARD_DEFAULTS.requestFirstTokenTimeout,   // 等待首个输出 token（推理模型建议调大）
        requestStreamIdleTimeout: CHAT_PARAMS_CARD_DEFAULTS.requestStreamIdleTimeout,  // 流式输出空闲
        requestTotalTimeout: CHAT_PARAMS_CARD_DEFAULTS.requestTotalTimeout,       // 单次生成总时长
        styleFilterEnabled: true,       // inline panel: strip AI-cliché fragments from replies
        showLatestUsageBar: false,      // inline panel: latest request token usage bar
        activeToolAggressiveness: 'adaptive',
        activeToolAggressivenessVersion: 2,

        useCharacterBackground: true,
        immersiveMode: false,
        uiTemplateEnabled: false,
        uiTemplateModel: '',
        uiTemplateAnalysisDepth: 4,
        uiTemplateInjectContext: false,
        uiTemplateMainModelAnalysis: true,
        uiTemplateBatchMode: true,
        uiTemplateJsonMode: true,
        uiTemplateMaxOutputTokens: 4096, // sub-model analysis budget, decoupled from chat maxOutputTokens
        fontFamily: 'modern',
        fontFamilyVersion: 4,
        fontSize: window.innerWidth > 768 ? 16 : 14,
        themeMode: 'system',
        // Conversation-list privacy mode (2026-11-25): blurs names, avatars,
        // previews and times in both conversation lists; a long press peeks at
        // one row. Persisted with the rest of settings, so it survives restarts.
        privacyMode: false,
        // Interface material (2026-11-26): acrylic frames plus a liquid-glass
        // input dock and tab bar. Off = the solid pre-material look. The tier is
        // still auto-detected (glass → acrylic → solid); this only lets a user
        // opt out on a device that can do it but is too slow for it.
        uiGlassEffects: true,
        // Page background (2026-11-26): 'off' | 'east-lake' | 'custom'.
        // Only the choice is persisted — a custom image lives as a file in the
        // app's private media directory, which the native backup packs wholesale.
        pageBackground: 'off',
        imageGenKey: '',
        imageModel: IMAGE_GEN_CARD_DEFAULTS.imageModel,   // 生图版本（NAI model id，-1/-5 为每次生成扣点）
        imageGenProviderId: 'sta1n',
        imageStyle: IMAGE_GEN_CARD_DEFAULTS.imageStyle,
        customImageArtists: IMAGE_GEN_CARD_DEFAULTS.customImageArtists,
        imageSize: IMAGE_GEN_CARD_DEFAULTS.imageSize,
        imageGenCount: IMAGE_GEN_CARD_DEFAULTS.imageGenCount,
        ttsEnabled: false,
        ttsAutoPlay: false,
        ttsService: 'system',
        ttsVoice: '',
        ttsCloudProviderId: 'custom',
        ttsCloudBaseUrl: '',
        ttsCloudModel: '',
        ttsCloudVoice: '',
        ttsCloudApiKey: '',
        ttsCloudSpeed: 1.0,
        ttsRate: 1.0,
        ttsPitch: 1.0,
        ttsDialogueOnly: false,
        ttsSkipActions: false,
        ttsMaxChars: 2000,
        // Model pool (2026-12-26): providerId -> ordered entries
        // ({ id, on, alias, vision }). It replaced the three fixed chat
        // slots; chat / vision / memory each bind to one (provider, model)
        // pair and the pickers list the enabled entries. Pure helpers live in
        // modules/model-pool.mjs.
        modelPool: {},
        modelPoolVersion: 0            // one-time migration flag (see useDataLoader)
    });

    // --- Token budget getters (pure reads of settings) ---
    const getContextTokenBudget = () => {
        // M5-D1: the budget priority is manual slider > model-window
        // inference > stored value. Auto mode (no manual override) derives
        // from what the provider's /models payload reported; a miss or a
        // 0-budget stored value falls through to the existing clamp (0 stays
        // "unlimited" for providers without window metadata).
        if (settings.contextTokenBudgetManual !== true) {
            const chatProviderId = String(settings.chatProviderId || settings.apiProviderId || '');
            const derived = resolveAutoContextBudget(settings.modelContextWindows, chatProviderId, settings.model);
            if (derived > 0) return derived;
        }
        const budget = Number(settings.contextTokenBudget);
        return Number.isFinite(budget) && budget > 0
            ? Math.max(CONTEXT_TOKEN_BUDGET_MIN, Math.min(CONTEXT_TOKEN_BUDGET_MAX, Math.round(budget)))
            : 0;
    };
    const getMaxOutputTokens = () => {
        const value = Number(settings.maxOutputTokens);
        return Number.isFinite(value) ? Math.max(256, Math.min(8192, Math.round(value))) : 4096;
    };
    // M5-D1: true when the effective budget currently comes from the
    // model-window inference rather than the manual slider (drives the UI's
    // 「自动」 badge).
    const isContextBudgetAuto = () => {
        if (settings.contextTokenBudgetManual === true) return false;
        const chatProviderId = String(settings.chatProviderId || settings.apiProviderId || '');
        return resolveAutoContextBudget(settings.modelContextWindows, chatProviderId, settings.model) > 0;
    };
    const getWorldInfoTokenBudget = () => {
        // M5-C2: manual slider > auto derivation (15% of the effective
        // context budget, clamped) > stored value. A 0 context budget means
        // "unlimited" and cannot seed a WI budget → stored value applies.
        if (settings.worldInfoTokenBudgetManual !== true) {
            const derived = deriveWorldInfoBudget(getContextTokenBudget());
            if (derived > 0) return derived;
        }
        const value = Number(settings.worldInfoTokenBudget);
        return Number.isFinite(value) ? Math.max(0, Math.min(16000, Math.round(value))) : 0;
    };
    // M5-C2: true when the effective WI budget currently comes from the auto
    // derivation (drives the panel's 「自动」 badge).
    const isWorldInfoBudgetAuto = () => {
        if (settings.worldInfoTokenBudgetManual === true) return false;
        return (deriveWorldInfoBudget(getContextTokenBudget()) ?? 0) > 0;
    };

    // --- Font family normalization (pure; DOM application stays in app.mjs) ---
    const normalizeFontFamily = (value) => ['modern', 'serif', 'system'].includes(value) ? value : 'modern';

    // --- Theme resolution (pure; DOM/system-bar application stays in app.mjs) ---
    const THEME_MODES = ['system', 'light', 'dark'];
    const normalizeThemeMode = (value) => THEME_MODES.includes(value) ? value : 'system';
    const themeMedia = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)');
    const resolveTheme = () => {
        const mode = normalizeThemeMode(settings.themeMode);
        return mode === 'system' ? (themeMedia && themeMedia.matches ? 'dark' : 'light') : mode;
    };

    // --- Settings UI option constants ---
    const fontFamilyOptions = [
        { value: 'modern', label: '现代通用字体' },
        { value: 'serif', label: '衬线字体' },
        { value: 'system', label: '系统字体' }
    ];
    const themeModeOptions = [
        { value: 'system', label: '跟随系统' },
        { value: 'light', label: '浅色' },
        { value: 'dark', label: '深色' }
    ];
    const imageStyleOptions = [
        { value: 'vertical', label: '韩漫小清新风' },
        { value: 'comicDoujin', label: '动漫同人风' },
        { value: 'r18', label: '2.5D唯美风' },
        { value: 'lolita25d', label: '2.5D唯美风（萝）' },
        { value: 'anime', label: '本子里番风' },
        { value: 'galgame', label: 'GalGame风' },
        { value: 'custom', label: '自定义' }
    ];
    // 生图版本（upstream STA1N parity）：V4.5 每张 -1 点，V5 每张 -5 点
    const imageModelOptions = [
        { value: 'nai-diffusion-4-5-full', label: 'V4.5 完整版（-1）' },
        { value: 'nai-diffusion-5-full', label: 'V5 完整版（-5）' }
    ];
    // V5 尚不支持这些画风的 artist 串，选中 V5 时从下拉里隐藏
    const v5UnsupportedImageStyles = new Set(['r18', 'lolita25d', 'anime']);
    const getImageModelName = (value) => (imageModelOptions.find(option => option.value === value)?.label
        || imageModelOptions[0].label).replace(/（[^）]*）$/, '');
    const availableImageStyleOptions = computed(() => settings.imageModel === 'nai-diffusion-5-full'
        ? imageStyleOptions.filter(option => !v5UnsupportedImageStyles.has(option.value))
        : imageStyleOptions);
    const imageSizeOptions = [
        { value: '竖图', label: '竖图' },
        { value: '横图', label: '横图' },
        { value: '方图', label: '方图' }
    ];
    const imageGenCountOptions = [2, 3, 4, 5, 6, 7, 8].map(count => ({
        value: count,
        label: `${count} 张`
    }));

    // --- Settings panel UI state ---
    const settingsHelpTopic = ref('');
    // `api` is gone (2026-12-01): API 连接与服务 became the standalone
    // apiconfig detail page, so its accordion state has no consumer left.
    const settingsSectionsOpen = reactive({
        user: false,
        advanced: false,
        localData: false
    });

    return {
        user,
        userProfiles,
        activeProfileId,
        showProfileDropdown,
        MAX_CONTEXT_SIZE,
        CONTEXT_TOKEN_BUDGET_DEFAULT,
        CONTEXT_TOKEN_BUDGET_MIN,
        CONTEXT_TOKEN_BUDGET_MAX,
        DEFAULT_API_PROVIDER_ID,
        DEFAULT_API_CONFIG,
        settings,
        getContextTokenBudget,
        isContextBudgetAuto,
        getMaxOutputTokens,
        getWorldInfoTokenBudget,
        isWorldInfoBudgetAuto,
        normalizeFontFamily,
        THEME_MODES,
        normalizeThemeMode,
        themeMedia,
        resolveTheme,
        fontFamilyOptions,
        themeModeOptions,
        imageStyleOptions,
        imageModelOptions,
        availableImageStyleOptions,
        getImageModelName,
        v5UnsupportedImageStyles,
        imageSizeOptions,
        imageGenCountOptions,
        settingsHelpTopic,
        settingsSectionsOpen
    };
}
