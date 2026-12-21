// useTts — glue between app.mjs and the two TTS engines (system + cloud API).
//
// Owns the TTS status/voice state, the service switch, the per-message speak
// entry points and the cloud-config sync. The state is self-held here; app.mjs
// destructures what its templates and the __ctx need (arch slimming C2: the
// moved code was byte-identical to the app.mjs originals except for the one
// -indent-level shift; `toggleSpeakMessage` / `stopSpeaking` kept their
// non-tts names on purpose). 2026-12-22: `toggleSpeakMessage` now marks the
// message before the speak and clears the mark on failure — the cloud engine
// resolves only after playback, which left the mark unlit while playing and
// stuck on afterwards.

import { ref, computed, watch, nextTick } from 'vue';
import RPHTts from '../modules/tts-engine.mjs';
import RPHCloudTts from '../modules/tts-cloud-engine.mjs';
import RPHTtsText from '../modules/tts-text.mjs';

export function useTts({ settings, currentCharacter, chatHistory, showToast, getTtsProviderById }) {
    // --- TTS 语音朗读（系统语音 + 云端 API 引擎） ---
    const ttsStatus = ref({ available: false, engineLabel: '', state: 'idle', error: '', checked: false });
    const ttsPlayingMessageId = ref(null);
    const ttsSettingsExpanded = ref(false);
    const ttsServiceOptions = [
        { id: 'system', name: '系统语音', desc: 'Android 系统引擎，无需下载', available: true },
        { id: 'cloud', name: '云端 API', desc: 'OpenAI 兼容接口，按量计费', available: true }
    ];
    let ttsStateListener = null;
    let cloudStateListener = null;

    const ensureTtsEngineListeners = () => {
        const handleEnd = (payload) => {
            if (payload && (payload.state === 'done' || payload.state === 'error' || payload.state === 'stop')) {
                if (ttsPlayingMessageId.value !== null) ttsPlayingMessageId.value = null;
            }
        };
        const systemEngine = RPHTts;
        if (!ttsStateListener && systemEngine?.onState) {
            ttsStateListener = handleEnd;
            systemEngine.onState(ttsStateListener);
        }
        // Attached once: this runs on every system status refresh, and a
        // session that starts on the cloud service never refreshes that status.
        if (!cloudStateListener && RPHCloudTts?.onState) {
            cloudStateListener = handleEnd;
            RPHCloudTts.onState(handleEnd);
        }
    };

    // Push the persisted cloud provider fields into the engine. The API
    // key is restored into settings from secure storage by the settings
    // loader; it only ever rides the runtime request header.
    const syncCloudTtsConfig = () => {
        RPHCloudTts.configure({
            baseUrl: settings.ttsCloudBaseUrl,
            apiKey: settings.ttsCloudApiKey,
            model: settings.ttsCloudModel,
            format: 'mp3'
        });
        return RPHCloudTts.isAvailable();
    };

    // Provider preset switching prefills baseUrl/model/voice once; the
    // user can then override any field freely.
    const onTtsCloudProviderChange = () => {
        const provider = getTtsProviderById(settings.ttsCloudProviderId);
        if (!provider) return;
        settings.ttsCloudBaseUrl = provider.baseUrl || '';
        settings.ttsCloudModel = provider.models?.[0] || '';
        settings.ttsCloudVoice = provider.voices?.[0] || '';
    };

    const ttsCloudVoiceOptions = computed(() => getTtsProviderById(settings.ttsCloudProviderId)?.voices || []);
    const ttsCloudModelOptions = computed(() => getTtsProviderById(settings.ttsCloudProviderId)?.models || []);

    // Keep the engine's provider snapshot and the settings status line in
    // step while the user edits cloud fields.
    watch(() => [settings.ttsCloudBaseUrl, settings.ttsCloudApiKey, settings.ttsCloudModel, settings.ttsCloudProviderId], () => {
        if (settings.ttsService === 'cloud') refreshTtsStatus();
    });

    // Candidate voices for the per-character voice picker: the system
    // engine lists device voices, the cloud engine lists cloud voices.
    const ttsVoiceChoices = ref([]);
    const loadTtsVoiceChoices = async () => {
        try {
            const engine = RPHTts;
            const voices = engine && typeof engine.getVoices === 'function' ? await engine.getVoices() : [];
            ttsVoiceChoices.value = (Array.isArray(voices) ? voices : [])
                .map(voice => typeof voice === 'string' ? voice : (voice?.name || voice?.voiceName || ''))
                .filter(Boolean);
        } catch (_) {
            ttsVoiceChoices.value = [];
        }
        return ttsVoiceChoices.value;
    };

    const refreshSystemTtsStatus = async () => {
        const engine = RPHTts;
        if (!engine) return false;
        try {
            const info = await engine.refreshStatus();
            ttsStatus.value = { ...info };
            ensureTtsEngineListeners();
            return !!info.available;
        } catch (error) {
            console.warn('[TTS] refresh status failed:', error);
            return false;
        }
    };

    const refreshTtsStatus = async () => {
        if (settings.ttsService === 'cloud') {
            const available = syncCloudTtsConfig();
            ttsStatus.value = {
                available,
                engineLabel: '云端 API',
                state: RPHCloudTts.getStatus().state,
                error: available ? '' : '未配置 Base URL',
                checked: true
            };
            return available;
        }
        const engine = RPHTts;
        if (!engine) {
            ttsStatus.value = { available: false, engineLabel: '', state: 'idle', error: '', checked: true };
            return false;
        }
        const ready = await refreshSystemTtsStatus();
        if (!ready) {
            ttsStatus.value = { available: false, engineLabel: '', state: 'idle', error: ttsStatus.value?.error || '', checked: true };
        }
        return ready;
    };

    const ttsStatusLabel = computed(() => {
        const info = ttsStatus.value;
        if (settings.ttsService === 'cloud') {
            if (!info.available) return '云端语音未配置（需填写 Base URL）';
            if (info.state === 'speaking') return '正在朗读…';
            return '云端语音引擎已就绪';
        }
        if (!info.checked && !info.available) return '语音引擎检测中…';
        if (!info.available) return '系统语音引擎不可用（仅 Android 设备支持）';
        if (info.state === 'speaking') return '正在朗读…';
        return '系统语音引擎已就绪';
    });

    const selectTtsService = (id) => {
        const service = ttsServiceOptions.find(option => option.id === id);
        if (!service || !service.available || settings.ttsService === id) return;
        stopSpeaking();
        settings.ttsService = id;
        if (id === 'cloud') {
            syncCloudTtsConfig();
            refreshTtsStatus();
        }
    };

    const ttsReadMode = computed({
        get: () => (settings.ttsDialogueOnly ? 'dialogue' : 'full'),
        set: (value) => { settings.ttsDialogueOnly = value === 'dialogue'; }
    });

    const ttsSpeakTextFor = (msg) => {
        const textModule = RPHTtsText;
        if (!msg || !textModule) return '';
        try {
            return textModule.extractSpeakText(msg.content || '', {
                dialogueOnly: !!settings.ttsDialogueOnly,
                skipActions: !!settings.ttsSkipActions,
                maxChars: Number(settings.ttsMaxChars) || 2000
            });
        } catch (_) {
            return '';
        }
    };

    const getCurrentTtsVoice = () => {
        const characterVoice = currentCharacter.value?.ttsVoice;
        return (typeof characterVoice === 'string' && characterVoice) ? characterVoice : (settings.ttsVoice || '');
    };

    const speakTtsTextViaSystem = async (text) => {
        const engine = RPHTts;
        if (!engine) throw new Error('语音引擎不可用');
        const ready = await refreshSystemTtsStatus();
        if (!ready) throw new Error('系统语音引擎不可用');
        await engine.speak({
            text,
            voice: getCurrentTtsVoice(),
            rate: Number(settings.ttsRate) || 1,
            pitch: Number(settings.ttsPitch) || 1
        });
        return true;
    };

    const speakTtsTextViaCloud = async (text) => {
        if (!syncCloudTtsConfig()) throw new Error('云端语音未配置 Base URL');
        const characterVoice = currentCharacter.value?.ttsVoice;
        const voice = (typeof characterVoice === 'string' && characterVoice)
            ? characterVoice
            : (settings.ttsCloudVoice || '');
        await RPHCloudTts.speak({
            text,
            voice,
            speed: Number(settings.ttsCloudSpeed) || 1
        });
        return true;
    };

    const speakTtsText = async (text) => {
        if (settings.ttsService === 'cloud') {
            try {
                return await speakTtsTextViaCloud(text);
            } catch (error) {
                console.warn('[TTS] cloud engine failed, falling back to system TTS:', error);
                showToast('云端语音失败，改用系统语音朗读', 'info');
            }
        }
        return speakTtsTextViaSystem(text);
    };

    const toggleSpeakMessage = async (index) => {
        const msg = chatHistory.value[index];
        if (!msg) return;
        if (ttsPlayingMessageId.value === msg.id) {
            await stopSpeaking();
            return;
        }
        if (ttsPlayingMessageId.value !== null) await stopSpeaking();
        if (!settings.ttsEnabled) {
            showToast('请先在设置中开启语音朗读', 'info');
            return;
        }
        const text = ttsSpeakTextFor(msg);
        if (!text) {
            showToast('这条回复没有可朗读的正文', 'info');
            return;
        }
        // Marked before the speak starts. The cloud engine only resolves once
        // the whole utterance has played, so a mark set afterwards would light
        // up after the fact and never clear; the system engine resolves right
        // away and the native done event clears the mark. The listeners are
        // attached here as well: a session that starts on the cloud service
        // has no end-state listener until its first system status refresh.
        ensureTtsEngineListeners();
        ttsPlayingMessageId.value = msg.id;
        try {
            await speakTtsText(text);
        } catch (error) {
            ttsPlayingMessageId.value = null;
            console.warn('[TTS] speak failed:', error);
            showToast('朗读失败: ' + String(error?.message || error), 'error');
        }
    };

    const stopSpeaking = async () => {
        ttsPlayingMessageId.value = null;
        const systemEngine = RPHTts;
        if (systemEngine) {
            try { await systemEngine.stop(); } catch (_) { /* 忽略停止异常 */ }
        }
        if (RPHCloudTts) {
            try { await RPHCloudTts.stop(); } catch (_) { /* ignore stop errors */ }
        }
    };

    const testTtsVoice = async () => {
        if (!settings.ttsEnabled) {
            showToast('请先开启语音朗读', 'info');
            return;
        }
        try {
            await speakTtsText('你好，这里是语音朗读测试。');
            showToast('正在测试朗读…', 'info');
        } catch (error) {
            console.warn('[TTS] test speak failed:', error);
            showToast('朗读失败: ' + String(error?.message || error), 'error');
        }
    };

    nextTick(() => {
        refreshTtsStatus();
    });

    return {
        ttsStatus, ttsStatusLabel, ttsPlayingMessageId, ttsSettingsExpanded, ttsServiceOptions, ttsReadMode, ttsVoiceChoices, ttsCloudVoiceOptions, ttsCloudModelOptions,
        selectTtsService, refreshTtsStatus, testTtsVoice, ttsSpeakTextFor, toggleSpeakMessage, stopSpeaking, loadTtsVoiceChoices, onTtsCloudProviderChange, getCurrentTtsVoice
    };
}
