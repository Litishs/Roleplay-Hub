// Behavior tests for the useTts composable (arch slimming C2). Uses the real
// engine modules: the system engine degrades to unavailable outside a WebView
// and the cloud engine is driven through a stubbed globalThis.fetch, so the
// speak/fallback paths are exercised without a device.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { nextTick, reactive, ref } from 'vue';
import RPHTtsText from '../src/modules/tts-text.mjs';
import RPHCloudTts from '../src/modules/tts-cloud-engine.mjs';
import { useTts } from '../src/composables/useTts.mjs';

const composableSource = await readFile(new URL('../src/composables/useTts.mjs', import.meta.url), 'utf8');

function makeHarness(overrides = {}, getTtsProviderById = null) {
    const settings = reactive({
        ttsEnabled: false,
        ttsService: 'system',
        ttsVoice: '',
        ttsRate: 1,
        ttsPitch: 1,
        ttsDialogueOnly: false,
        ttsSkipActions: false,
        ttsMaxChars: 2000,
        ttsAutoPlay: false,
        ttsCloudProviderId: 'custom',
        ttsCloudBaseUrl: '',
        ttsCloudApiKey: '',
        ttsCloudModel: '',
        ttsCloudVoice: '',
        ttsCloudSpeed: 1,
        ...overrides
    });
    const currentCharacter = ref(null);
    const chatHistory = ref([]);
    const toasts = [];
    const tts = useTts({
        settings,
        currentCharacter,
        chatHistory,
        showToast: (message, type) => toasts.push({ message, type }),
        getTtsProviderById: getTtsProviderById || (() => null)
    });
    return { tts, settings, currentCharacter, chatHistory, toasts };
}

// A cloud playback the test can hold open: fetch answers with a small blob and
// the media element is replaced by a stub whose play() resolves at once but
// which only ends or fails when the test emits the event.
function holdCloudPlayback(t) {
    const originalFetch = globalThis.fetch;
    const originalAudio = globalThis.Audio;
    const instances = [];
    class FakeAudio {
        constructor(src) {
            this.src = src;
            this.listeners = new Map();
            this.playCalls = 0;
            this.paused = false;
            instances.push(this);
        }
        addEventListener(type, listener) {
            if (!this.listeners.has(type)) this.listeners.set(type, []);
            this.listeners.get(type).push(listener);
        }
        removeEventListener(type, listener) {
            this.listeners.set(type, (this.listeners.get(type) || []).filter(fn => fn !== listener));
        }
        play() {
            this.playCalls += 1;
            return Promise.resolve();
        }
        pause() { this.paused = true; }
        removeAttribute() { /* the engine clears src when it tears playback down */ }
        emit(type) { (this.listeners.get(type) || []).slice().forEach(fn => fn()); }
    }
    globalThis.fetch = async () => ({ ok: true, blob: async () => new Blob([new Uint8Array([1, 2, 3, 4])]) });
    globalThis.Audio = FakeAudio;
    t.after(() => {
        globalThis.fetch = originalFetch;
        globalThis.Audio = originalAudio;
        RPHCloudTts.configure({});
    });
    return instances;
}

// Waits until the cloud engine has reached the media element.
async function untilAudioStarts(instances) {
    for (let i = 0; i < 60 && instances.length === 0; i++) await new Promise(r => setImmediate(r));
    assert.equal(instances.length, 1, 'the cloud engine reached the media element exactly once');
}

// --- status label ---

test('a fresh instance reports the detecting label before the engine check', () => {
    const { tts } = makeHarness();
    assert.equal(tts.ttsStatus.value.checked, false);
    assert.equal(tts.ttsStatusLabel.value, '语音引擎检测中…');
});

test('after the startup refresh the label reports the unavailable system engine', async () => {
    const { tts } = makeHarness();
    await nextTick();
    // refreshTtsStatus is async: drain microtasks until the engine check lands.
    for (let i = 0; i < 20 && !tts.ttsStatus.value.checked; i++) await new Promise(r => setImmediate(r));
    assert.equal(tts.ttsStatus.value.checked, true);
    assert.equal(tts.ttsStatusLabel.value, '系统语音引擎不可用（仅 Android 设备支持）');
});

test('the label reflects speaking and ready states', () => {
    const { tts } = makeHarness();
    tts.ttsStatus.value = { available: true, engineLabel: '', state: 'speaking', error: '', checked: true };
    assert.equal(tts.ttsStatusLabel.value, '正在朗读…');
    tts.ttsStatus.value = { available: true, engineLabel: '', state: 'idle', error: '', checked: true };
    assert.equal(tts.ttsStatusLabel.value, '系统语音引擎已就绪');
});

// --- selectTtsService ---

test('the service picker offers exactly the system and cloud engines', () => {
    const { tts } = makeHarness();
    assert.deepEqual(tts.ttsServiceOptions, [
        { id: 'system', name: '系统语音', desc: 'Android 系统引擎，无需下载', available: true },
        { id: 'cloud', name: '云端 API', desc: 'OpenAI 兼容接口，按量计费', available: true }
    ]);
});

test('selectTtsService ignores unknown ids', () => {
    const { tts, settings } = makeHarness();
    tts.selectTtsService('local');
    assert.equal(settings.ttsService, 'system');
    tts.selectTtsService(undefined);
    assert.equal(settings.ttsService, 'system');
});

test('selectTtsService no-ops on the same service without stopping playback', () => {
    const { tts } = makeHarness();
    tts.ttsPlayingMessageId.value = 'm1';
    tts.selectTtsService('system');
    assert.equal(tts.ttsPlayingMessageId.value, 'm1', 'stopSpeaking must not run on a same-id switch');
});

test('selectTtsService stops playback before switching', () => {
    const { tts, settings } = makeHarness();
    tts.ttsPlayingMessageId.value = 'm1';
    tts.selectTtsService('cloud');
    assert.equal(settings.ttsService, 'cloud');
    assert.equal(tts.ttsPlayingMessageId.value, null);
});

test('cloud without a base URL reports the unconfigured label and engine stays unavailable', () => {
    const { tts, settings } = makeHarness();
    tts.selectTtsService('cloud');
    assert.equal(settings.ttsService, 'cloud');
    assert.equal(RPHCloudTts.isAvailable(), false);
    assert.equal(tts.ttsStatusLabel.value, '云端语音未配置（需填写 Base URL）');
});

test('cloud with a base URL configures the engine and reports the ready label', () => {
    const { tts } = makeHarness({ ttsCloudBaseUrl: 'https://api.example.com/v1/' });
    tts.selectTtsService('cloud');
    assert.equal(RPHCloudTts.isAvailable(), true);
    assert.equal(tts.ttsStatusLabel.value, '云端语音引擎已就绪');
    assert.equal(tts.ttsStatus.value.engineLabel, '云端 API');
    // The speaking state reads the same label under the cloud engine too.
    tts.ttsStatus.value = { ...tts.ttsStatus.value, state: 'speaking' };
    assert.equal(tts.ttsStatusLabel.value, '正在朗读…');
});

// --- ttsReadMode / speak text / voice ---

test('ttsReadMode maps settings.ttsDialogueOnly in both directions', () => {
    const { tts, settings } = makeHarness();
    assert.equal(tts.ttsReadMode.value, 'full');
    settings.ttsDialogueOnly = true;
    assert.equal(tts.ttsReadMode.value, 'dialogue');
    tts.ttsReadMode.value = 'full';
    assert.equal(settings.ttsDialogueOnly, false);
    tts.ttsReadMode.value = 'dialogue';
    assert.equal(settings.ttsDialogueOnly, true);
});

test('ttsSpeakTextFor equals extractSpeakText with the settings-driven options', () => {
    const { tts } = makeHarness({ ttsSkipActions: true, ttsMaxChars: 12 });
    const msg = { id: 'm1', content: '开场白\n*她转身离开*\n第一句话。第二句话！' };
    assert.equal(
        tts.ttsSpeakTextFor(msg),
        RPHTtsText.extractSpeakText(msg.content, {
            dialogueOnly: false,
            skipActions: true,
            maxChars: 12
        })
    );
});

test('ttsSpeakTextFor honours dialogue-only mode and its default max chars', () => {
    const { tts } = makeHarness({ ttsDialogueOnly: true });
    const msg = { id: 'm1', content: '她轻声说：「好的，我等你。」然后走开了。\n第一句话。第二句话！' };
    assert.equal(
        tts.ttsSpeakTextFor(msg),
        RPHTtsText.extractSpeakText(msg.content, {
            dialogueOnly: true,
            skipActions: false,
            maxChars: 2000
        })
    );
});

test('ttsSpeakTextFor returns empty for missing or blank messages', () => {
    const { tts } = makeHarness();
    assert.equal(tts.ttsSpeakTextFor(null), '');
    assert.equal(tts.ttsSpeakTextFor({ id: 'm1', content: '   ' }), '');
});

test('getCurrentTtsVoice prefers the character voice over the global setting', () => {
    const { tts, settings, currentCharacter } = makeHarness({ ttsVoice: 'global-voice' });
    assert.equal(tts.getCurrentTtsVoice(), 'global-voice');
    currentCharacter.value = { ttsVoice: 'char-voice' };
    assert.equal(tts.getCurrentTtsVoice(), 'char-voice');
    currentCharacter.value = { ttsVoice: '' };
    assert.equal(tts.getCurrentTtsVoice(), 'global-voice');
    currentCharacter.value = null;
    settings.ttsVoice = '';
    assert.equal(tts.getCurrentTtsVoice(), '');
});

test('loadTtsVoiceChoices resolves without a WebView and yields the engine list', async () => {
    const { tts } = makeHarness();
    const voices = await tts.loadTtsVoiceChoices();
    assert.deepEqual(voices, []);
    assert.deepEqual(tts.ttsVoiceChoices.value, []);
});

// --- toggleSpeakMessage ---

test('toggleSpeakMessage ignores out-of-range indexes', async () => {
    const { tts, chatHistory, toasts } = makeHarness();
    chatHistory.value = [{ id: 'm1', content: '你好' }];
    await tts.toggleSpeakMessage(5);
    await tts.toggleSpeakMessage(-1);
    assert.deepEqual(toasts, []);
    assert.equal(tts.ttsPlayingMessageId.value, null);
});

test('toggleSpeakMessage stops when the same message is toggled again', async () => {
    const { tts, chatHistory, settings } = makeHarness();
    settings.ttsEnabled = true;
    chatHistory.value = [{ id: 'm1', content: '你好' }];
    tts.ttsPlayingMessageId.value = 'm1';
    await tts.toggleSpeakMessage(0);
    assert.equal(tts.ttsPlayingMessageId.value, null);
});

test('toggleSpeakMessage requires the master switch first', async () => {
    const { tts, chatHistory, settings, toasts } = makeHarness();
    settings.ttsEnabled = false;
    chatHistory.value = [{ id: 'm1', content: '你好' }];
    await tts.toggleSpeakMessage(0);
    assert.ok(toasts.some(t => t.message === '请先在设置中开启语音朗读' && t.type === 'info'));
    assert.equal(tts.ttsPlayingMessageId.value, null);
});

test('toggleSpeakMessage reports messages with no speakable content', async () => {
    const { tts, chatHistory, settings, toasts } = makeHarness();
    settings.ttsEnabled = true;
    chatHistory.value = [{ id: 'm1', content: '<html><body></body></html>' }];
    await tts.toggleSpeakMessage(0);
    assert.ok(toasts.some(t => t.message === '这条回复没有可朗读的正文' && t.type === 'info'));
    assert.equal(tts.ttsPlayingMessageId.value, null);
});

test('toggleSpeakMessage stops the still-playing message before starting another', async () => {
    // stopSpeaking is the only thing that clears the playing id on this path:
    // the speak failure below never touches it. If the guard flipped (stop only
    // when idle), the stale id would survive the toggle and the assert would
    // catch it — no engine patching needed (both engines are frozen in Node).
    const { tts, chatHistory, toasts } = makeHarness({ ttsEnabled: true });
    chatHistory.value = [{ id: 'm1', content: '一' }, { id: 'm2', content: '二' }];
    tts.ttsPlayingMessageId.value = 'm1';
    await tts.toggleSpeakMessage(1);
    assert.equal(tts.ttsPlayingMessageId.value, null, 'the still-playing message must be stopped first');
    assert.ok(toasts.some(t2 => t2.message.startsWith('朗读失败')),
        'the new speak attempt still surfaces its own failure');
});

test('a cloud playback is marked while it plays and unmarked when the engine reports done', async (t) => {
    // The cloud engine resolves only after the whole utterance has played, so
    // a mark set afterwards would light up after the fact and never clear.
    // This harness starts on the cloud service: no system status refresh has
    // attached the engine listeners yet when the speak begins.
    const instances = holdCloudPlayback(t);
    const { tts, chatHistory, toasts } = makeHarness({
        ttsEnabled: true,
        ttsService: 'cloud',
        ttsCloudBaseUrl: 'https://api.example.com/v1/'
    });
    chatHistory.value = [{ id: 'm1', content: '你好世界' }];
    const speaking = tts.toggleSpeakMessage(0);
    await untilAudioStarts(instances);
    assert.equal(instances[0].playCalls, 1, 'the audio is rolling');
    assert.equal(tts.ttsPlayingMessageId.value, 'm1', 'the message is marked as playing while the audio still runs');

    instances[0].emit('ended');
    await speaking;
    assert.equal(tts.ttsPlayingMessageId.value, null, 'the engine done event cleared the mark');
    assert.deepEqual(toasts, []);
});

test('toggling the playing message again stops a cloud playback in flight', async (t) => {
    const instances = holdCloudPlayback(t);
    const { tts, chatHistory, toasts } = makeHarness({
        ttsEnabled: true,
        ttsService: 'cloud',
        ttsCloudBaseUrl: 'https://api.example.com/v1/'
    });
    chatHistory.value = [{ id: 'm1', content: '你好世界' }];
    const speaking = tts.toggleSpeakMessage(0);
    await untilAudioStarts(instances);

    // Bounded: a toggle that restarts the playback instead of stopping it
    // would never return (the stub element only ends when told to).
    let guard = null;
    try {
        await Promise.race([
            tts.toggleSpeakMessage(0),
            new Promise((_, reject) => { guard = setTimeout(() => reject(new Error('the second toggle did not return: it restarted the playback instead of stopping it')), 2000); })
        ]);
    } finally {
        clearTimeout(guard);
    }
    assert.equal(instances.length, 1, 'the second toggle did not start another playback');
    assert.equal(instances[0].paused, true, 'the engine tore the audio element down');
    assert.equal(tts.ttsPlayingMessageId.value, null, 'the stop cleared the mark');
    assert.deepEqual(toasts, []);

    // The abandoned element reports an error once its src is gone; the speak
    // that was stopped returns quietly and leaves no mark behind.
    instances[0].emit('error');
    await speaking;
    assert.equal(tts.ttsPlayingMessageId.value, null, 'a stopped playback leaves no mark behind');
    assert.deepEqual(toasts, []);
});

test('toggleSpeakMessage reports system engine failures and never marks playing', async (t) => {
    const warnings = [];
    const originalWarn = console.warn;
    t.after(() => { console.warn = originalWarn; });
    console.warn = (...args) => warnings.push(args.map(String).join(' '));
    const { tts, chatHistory, settings, toasts } = makeHarness();
    settings.ttsEnabled = true;
    chatHistory.value = [{ id: 'm1', content: '你好世界' }];
    await tts.toggleSpeakMessage(0);
    assert.ok(toasts.some(t2 => t2.message === '朗读失败: 系统语音引擎不可用' && t2.type === 'error'),
        `expected the exact failure toast, got ${JSON.stringify(toasts)}`);
    assert.ok(warnings.some(w => w === '[TTS] speak failed: Error: 系统语音引擎不可用'),
        `expected the exact warn breadcrumb, got ${JSON.stringify(warnings)}`);
    assert.equal(tts.ttsPlayingMessageId.value, null);
});

test('a cloud speak failure falls back to the system engine and passes settings speed', async (t) => {
    const originalFetch = globalThis.fetch;
    const bodies = [];
    t.after(() => {
        globalThis.fetch = originalFetch;
        RPHCloudTts.configure({});
    });
    globalThis.fetch = async (_url, options) => {
        bodies.push(JSON.parse(options.body));
        throw new Error('network down');
    };
    const { tts, chatHistory, settings, toasts } = makeHarness({
        ttsEnabled: true,
        ttsService: 'cloud',
        ttsCloudBaseUrl: 'https://api.example.com/v1/',
        ttsCloudSpeed: 1.5,
        ttsCloudVoice: 'cloud-voice'
    });
    chatHistory.value = [{ id: 'm1', content: '你好世界' }];
    await tts.toggleSpeakMessage(0);
    assert.ok(toasts.some(t2 => t2.message === '云端语音失败，改用系统语音朗读' && t2.type === 'info'),
        `expected the fallback toast, got ${JSON.stringify(toasts)}`);
    assert.ok(toasts.some(t2 => t2.message === '朗读失败: 系统语音引擎不可用' && t2.type === 'error'),
        'the fallback must still surface the system-engine failure');
    assert.equal(tts.ttsPlayingMessageId.value, null);
    assert.deepEqual(bodies.map(b => b.speed), [1.5], 'the composable passes the settings speed through');
    assert.equal(bodies[0].voice, 'cloud-voice', 'the cloud voice falls back to the settings value');
    assert.equal(bodies[0].response_format, 'mp3', 'the engine is configured for mp3');

    // The composable's own fallback (not the engine's) guards a zero speed.
    settings.ttsCloudSpeed = 0;
    await tts.toggleSpeakMessage(0);
    assert.equal(bodies[1].speed, 1, 'a zero speed falls back to 1');

    // The character voice wins over the settings voice on the cloud path too.
    const second = makeHarness({
        ttsEnabled: true,
        ttsService: 'cloud',
        ttsCloudBaseUrl: 'https://api.example.com/v1/',
        ttsCloudVoice: 'cloud-voice'
    });
    second.currentCharacter.value = { ttsVoice: 'char-voice' };
    second.chatHistory.value = [{ id: 'm1', content: '你好世界' }];
    await second.tts.toggleSpeakMessage(0);
    assert.equal(bodies[bodies.length - 1].voice, 'char-voice', 'the character voice wins on the cloud path');
});

test('toggling under an unconfigured cloud engine falls back with the generic toasts', async (t) => {
    // The misconfiguration error thrown inside the cloud branch is swallowed by
    // the fallback catch — the user always sees the generic fallback pair (the
    // engine has its own Base URL guard underneath, so behaviour is identical).
    const originalFetch = globalThis.fetch;
    t.after(() => {
        globalThis.fetch = originalFetch;
        RPHCloudTts.configure({});
    });
    globalThis.fetch = async () => { throw new Error('network down'); };
    const { tts, chatHistory, toasts } = makeHarness({
        ttsEnabled: true,
        ttsService: 'cloud',
        ttsCloudBaseUrl: ''
    });
    chatHistory.value = [{ id: 'm1', content: '你好世界' }];
    await tts.toggleSpeakMessage(0);
    assert.deepEqual(toasts.map(t2 => [t2.message, t2.type]), [
        ['云端语音失败，改用系统语音朗读', 'info'],
        ['朗读失败: 系统语音引擎不可用', 'error']
    ]);
});

// --- cloud provider options / preset prefill ---

test('cloud voice and model options read the selected provider', () => {
    const provider = { id: 'openai', baseUrl: 'https://api.openai.com/v1/', models: ['tts-1', 'tts-1-hd'], voices: ['alloy', 'nova'] };
    const withProvider = makeHarness({ ttsCloudProviderId: 'openai' }, (id) => (id === 'openai' ? provider : null));
    assert.deepEqual(withProvider.tts.ttsCloudVoiceOptions.value, ['alloy', 'nova']);
    assert.deepEqual(withProvider.tts.ttsCloudModelOptions.value, ['tts-1', 'tts-1-hd']);

    const noProvider = makeHarness({ ttsCloudProviderId: 'custom' });
    assert.deepEqual(noProvider.tts.ttsCloudVoiceOptions.value, []);
    assert.deepEqual(noProvider.tts.ttsCloudModelOptions.value, []);
});

test('onTtsCloudProviderChange prefills the provider defaults once', () => {
    const provider = { id: 'openai', baseUrl: 'https://api.openai.com/v1/', models: ['tts-1', 'tts-1-hd'], voices: ['alloy', 'nova'] };
    const { tts, settings } = makeHarness({ ttsCloudProviderId: 'openai' }, (id) => (id === 'openai' ? provider : null));
    tts.onTtsCloudProviderChange();
    assert.equal(settings.ttsCloudBaseUrl, 'https://api.openai.com/v1/');
    assert.equal(settings.ttsCloudModel, 'tts-1');
    assert.equal(settings.ttsCloudVoice, 'alloy');

    // An unknown provider must not wipe the current fields.
    settings.ttsCloudProviderId = 'custom';
    settings.ttsCloudBaseUrl = 'KEEP';
    tts.onTtsCloudProviderChange();
    assert.equal(settings.ttsCloudBaseUrl, 'KEEP', 'an unknown provider is a no-op');
});

// --- stop / test voice ---

test('stopSpeaking clears the playing id and does not throw', async () => {
    const { tts } = makeHarness();
    tts.ttsPlayingMessageId.value = 'm1';
    await tts.stopSpeaking();
    assert.equal(tts.ttsPlayingMessageId.value, null);
});

test('testTtsVoice respects the master switch', async () => {
    const { tts, settings, toasts } = makeHarness();
    settings.ttsEnabled = false;
    await tts.testTtsVoice();
    assert.ok(toasts.some(t => t.message === '请先开启语音朗读' && t.type === 'info'));
    assert.equal(toasts.some(t => t.message.startsWith('朗读失败')), false);
});

test('testTtsVoice speaks when enabled and surfaces engine failures', async (t) => {
    const warnings = [];
    const originalWarn = console.warn;
    t.after(() => { console.warn = originalWarn; });
    console.warn = (...args) => warnings.push(args.map(String).join(' '));
    const { tts, settings, toasts } = makeHarness();
    settings.ttsEnabled = true;
    await tts.testTtsVoice();
    assert.ok(toasts.some(t2 => t2.message === '朗读失败: 系统语音引擎不可用' && t2.type === 'error'),
        `expected the exact failure toast (system engine unavailable in Node), got ${JSON.stringify(toasts)}`);
    assert.ok(warnings.some(w => w === '[TTS] test speak failed: Error: 系统语音引擎不可用'),
        `expected the exact warn breadcrumb, got ${JSON.stringify(warnings)}`);
});

// --- cloud-field watcher ---

test('editing cloud fields refreshes the engine only under the cloud service', async (t) => {
    t.after(() => RPHCloudTts.configure({}));
    const { tts, settings } = makeHarness({ ttsService: 'cloud', ttsCloudBaseUrl: 'https://api.example.com/v1/' });
    await nextTick();
    assert.equal(tts.ttsStatusLabel.value, '云端语音引擎已就绪');

    // Clearing the base URL under the cloud service must flip the label.
    settings.ttsCloudBaseUrl = '';
    await nextTick();
    assert.equal(tts.ttsStatusLabel.value, '云端语音未配置（需填写 Base URL）');

    // Back on the system engine, cloud-field edits must not touch the label.
    settings.ttsService = 'system';
    await nextTick();
    const systemLabel = tts.ttsStatusLabel.value;
    assert.equal(systemLabel, '系统语音引擎不可用（仅 Android 设备支持）');
    settings.ttsCloudBaseUrl = 'https://api.example.com/v1/';
    await nextTick();
    assert.equal(tts.ttsStatusLabel.value, systemLabel, 'no cloud refresh under the system service');
});

// --- engine end-callback pin ---
// The engines expose no emit API outside a WebView (listener sets are module
// closures), so the done/error/stop -> clear-playing-id behaviour is pinned by
// source contract here; it is exercised on-device.

test('the engine end-state callback clears the playing id on terminal states', () => {
    assert.match(composableSource, /payload\.state === 'done' \|\| payload\.state === 'error' \|\| payload\.state === 'stop'/);
    assert.match(composableSource, /if \(ttsPlayingMessageId\.value !== null\) ttsPlayingMessageId\.value = null;/);
    assert.match(composableSource, /RPHCloudTts\.onState\(handleEnd\)/);
});

test('selectTtsService keeps its unavailable-service guard', () => {
    assert.match(composableSource, /!service\.available/);
});
