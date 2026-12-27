// Behavior + wiring tests for the composer's 「选择模型」 menu and the tool
// strip's 「对话设置」 panel (2026-12-26 model pool).
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { computed, reactive, ref } from 'vue';
import { useModelPicker } from '../src/composables/useModelPicker.mjs';

const read = (path) => readFile(new URL(path, import.meta.url), 'utf8');

// The real composable over a small pool: one built-in provider, one custom
// relay (one enabled, one disabled entry) and a provider with no model.
const createHarness = () => {
    const settings = reactive({
        model: 'ds-chat', chatProviderId: 'deepseek',
        modelPool: {
            relay: [
                { id: 'relay-vision', on: true, alias: '看图', vision: true },
                { id: 'relay-off', on: false, alias: '', vision: false }
            ],
            deepseek: [{ id: 'ds-chat', on: true, alias: '', vision: false }]
        }
    });
    const open = ref(false);
    const addedProviderOptions = computed(() => [
        { id: 'deepseek', name: 'DeepSeek' },
        { id: 'relay', name: '我的中转' },
        { id: 'empty', name: '空供应商' }
    ]);
    const picks = [];
    const state = reactive({ managed: 0, effort: 3 });
    const picker = reactive(useModelPicker({
        settings,
        open,
        addedProviderOptions,
        isCustomProvider: id => id !== 'deepseek',
        selectChatModel: (providerId, modelId) => { picks.push([providerId, modelId]); open.value = false; return true; },
        reasoningEffortSlider: computed({ get: () => state.effort, set: value => { state.effort = value; } }),
        reasoningEffortLabel: computed(() => `档位 ${state.effort}`),
        manage: () => { state.managed += 1; }
    }));
    return { settings, open, picker, picks, state };
};

test('the provider level lists added providers that have an enabled entry, in list order', () => {
    const { picker } = createHarness();
    assert.deepEqual(picker.providers.map(provider => [provider.id, provider.name, provider.builtin, provider.count]), [
        ['deepseek', 'DeepSeek', true, 1],
        ['relay', '我的中转', false, 1]
    ], 'the provider without models is not offered; disabled entries do not count');
    assert.equal(picker.totalCount, 2);
    assert.equal(picker.level, 'models');
});

test('the model list follows the provider list order and skips disabled entries', () => {
    const { picker } = createHarness();
    assert.deepEqual(picker.groups.map(group => [group.providerId, group.models.map(model => model.label)]), [
        ['deepseek', ['ds-chat']],
        ['relay', ['看图']]
    ], 'deepseek comes first although its pool key was added last');
    assert.equal(picker.groupCount, 2);
    assert.equal(picker.activeProvider.id, 'all');
    assert.equal(picker.activeProvider.count, 2);
});

test('the search matches ids and aliases and leaves providers without hits out', () => {
    const { picker } = createHarness();
    picker.query = '看图';
    assert.deepEqual(picker.groups.map(group => group.providerId), ['relay'], 'aliases are searchable');
    picker.query = 'DS-CHAT';
    assert.deepEqual(picker.groups.map(group => group.providerId), ['deepseek'], 'the search ignores case');
    picker.query = 'relay-off';
    assert.equal(picker.groupCount, 0, 'a disabled entry never matches');
    assert.deepEqual(picker.groups, []);
});

test('the provider scope narrows the list and the tier-1 row names that provider', () => {
    const { picker } = createHarness();
    picker.showProviders();
    assert.equal(picker.level, 'providers');
    picker.showModels('relay');
    assert.equal(picker.level, 'models');
    assert.equal(picker.providerId, 'relay');
    assert.deepEqual(picker.activeProvider, { id: 'relay', name: '我的中转', builtin: false, count: 1 });
    assert.deepEqual(picker.groups.map(group => group.providerId), ['relay']);
    picker.query = 'ds-chat';
    assert.equal(picker.groupCount, 0, 'another provider\'s model is out of scope');
    picker.showModels();
    assert.equal(picker.providerId, 'all', 'no argument means every provider');
});

test('every opening lands on the model list with an empty search; the provider scope sticks', async () => {
    const { picker, open } = createHarness();
    open.value = true;
    picker.showProviders();
    picker.showModels('relay');
    picker.query = 'x';
    open.value = false;
    await Promise.resolve();
    open.value = true;
    await Promise.resolve();
    assert.equal(picker.level, 'models');
    assert.equal(picker.query, '');
    assert.equal(picker.providerId, 'relay');
});

test('picking a row binds the chat pair in one call and 管理模型 leaves for the settings page', () => {
    const { picker, open, picks, state } = createHarness();
    assert.equal(picker.isCurrent('deepseek', 'ds-chat'), true);
    assert.equal(picker.isCurrent('relay', 'ds-chat'), false, 'the provider is part of the identity');
    open.value = true;
    picker.pick('relay', 'relay-vision');
    assert.deepEqual(picks, [['relay', 'relay-vision']]);
    assert.equal(open.value, false, 'the selection closes the menu');
    open.value = true;
    picker.manage();
    assert.equal(open.value, false);
    assert.equal(state.managed, 1);
});

test('the 思考强度 slider writes through the provided computed', () => {
    const { picker, state } = createHarness();
    assert.equal(picker.effort, 3);
    assert.equal(picker.effortLabel, '档位 3');
    picker.effort = 5;
    assert.equal(state.effort, 5);
    assert.equal(picker.effortLabel, '档位 5');
});

test('MessageInput and the popover wire the menu without the whole appContext', async () => {
    const [composer, picker] = await Promise.all([
        read('../src/components/chat/MessageInput.vue'),
        read('../src/components/chat/ModelPickerPopover.vue')
    ]);
    // The composer assembles the narrowed context from members it already has.
    assert.match(composer, /isCustomProvider: ctx\?\.isCustomApiProviderId,/);
    assert.match(composer, /manage: \(\) => \{ if \(ctx\) ctx\.currentView\.value = 'apiconfig'; \}/,
        '管理模型 / 去添加 lead to the API page');
    // The popover: provider rows carry the 内置/自定义 badge and the current mark.
    assert.match(picker, /v-for="provider in picker\.providers"/);
    assert.match(picker, /:class="\{ 'is-cur': picker\.providerId === provider\.id \}"/);
    assert.match(picker, /:class="\{ 'is-cur': picker\.isCurrent\(group\.providerId, model\.id\) \}"/);
    assert.match(picker, /v-if="picker\.groupCount === 0"/, 'the list has an empty state');
    // The tier-2 header chevron points right (tapping it swaps in the provider
    // list), not down (2026-12-27 maintainer feedback).
    assert.match(picker, /mp-chev--right/);
    assert.doesNotMatch(picker, /mp-chev--down/);
    // The tier swap slides instead of snapping: one keyed wrapper per level,
    // out-in so the lists never overlap (2026-12-27).
    assert.match(picker, /<transition mode="out-in"/);
    assert.match(picker, /v-if="picker\.level === 'providers'" key="providers" class="mp-pop-body"/);
    assert.match(picker, /v-else key="models" class="mp-pop-body"/);
    // The 思考强度 slider: the thick pill look lives in styles.css, the filled
    // portion rides the --fill binding on the current value.
    assert.match(picker, /class="range-pill" :style="\{ '--fill': \(picker\.effort \/ 5 \* 100\) \+ '%' \}"/);
});

test('the pill slider styles live in styles.css: thick track, white knob, accent fill', async () => {
    const css = await read('../assets/css/styles.css');
    assert.match(css, /\.range-pill \{/, 'the shared range style exists');
    assert.match(css, /--pill-fill: var\(--mp-accent, #2563eb\);/, 'the fill reads the accent (brightened on dark surfaces)');
    assert.match(css, /height: 0\.75rem;\s*\n\s*border-radius: 999px;\s*\n\s*background: linear-gradient\(to right, var\(--pill-fill\) var\(--fill, 50%\), var\(--pill-track\) var\(--fill, 50%\)\);/,
        'the track is a thick pill split at --fill');
    assert.match(css, /\.range-pill::-webkit-slider-thumb \{[\s\S]*?background: #ffffff;/, 'the knob is white');
    assert.match(css, /\[data-theme='dark'\] \.range-pill \{\s*\n\s*--pill-track: var\(--d-border\);/, 'the dark theme swaps the unfilled track');
    assert.match(css, /\[data-theme='dark'\] \.quick-popover-surface \{[\s\S]*?--mp-accent: #3b82f6;/, 'dark popover surfaces brighten the accent');
    assert.match(css, /\.mp-pop-body \{/, 'the tier-swap wrapper keeps the column layout');
    assert.doesNotMatch(css, /mp-effort-range|mp-chev--down/, 'the old class names are gone');
});

test('the composer popovers are mutually exclusive', async () => {
    const { notifyComposerPopoverOpen, onComposerPopoverOpen } = await import('../src/modules/composer-popovers.mjs');
    const seen = [];
    const off = onComposerPopoverOpen((source) => seen.push(source));
    notifyComposerPopoverOpen('model-picker');
    off();
    notifyComposerPopoverOpen('chat-params');
    assert.deepEqual(seen, ['model-picker'], 'unsubscribed listeners stop receiving');
    // Both components subscribe and announce through the module.
    const [params, picker] = await Promise.all([
        read('../src/components/chat/ChatParamsButton.vue'),
        read('../src/components/chat/ModelPickerPopover.vue')
    ]);
    for (const [source, mine] of [
        ['chat-params', params],
        ['model-picker', picker]
    ]) {
        assert.match(mine, new RegExp(String.raw`notifyComposerPopoverOpen\('${source}'\)`), `${source} announces itself`);
        assert.match(mine, new RegExp(String.raw`source !== '${source}'`), `${source} closes for the other's announcement`);
    }
    assert.match(params, /import \{ notifyComposerPopoverOpen, onComposerPopoverOpen \} from "\.\.\/\.\.\/modules\/composer-popovers\.mjs";/);
    assert.match(picker, /import \{ notifyComposerPopoverOpen, onComposerPopoverOpen \} from "\.\.\/\.\.\/modules\/composer-popovers\.mjs";/);
    assert.match(params, /unsubscribePopovers\(\);/, 'the listener goes with the component');
    assert.match(picker, /onBeforeUnmount\(\(\) => unsubscribePopovers\(\)\);/, 'the listener goes with the component');
});

test('the composer tool strip hosts the fixed button order, the top bar hosts 自动生图', async () => {
    const [composer, indexHtml] = await Promise.all([
        read('../src/components/chat/MessageInput.vue'),
        read('../index.html')
    ]);
    // The maintainer's fixed order (2026-12-27): 发送图片 单次指令 上下文 分支
    // 选择模型 对话设置 — the status dock entry trails it when it appears.
    const at = (needle) => composer.indexOf(needle);
    const sendImage = at('发送图片（');
    const instruction = at('title="单次系统指令"');
    const context = at('title="查看真实上下文请求"');
    const branch = at('剧情分支：');
    const modelPicker = at('title="选择模型"');
    const chatParams = at('<chat-params-button></chat-params-button>');
    assert.ok(sendImage > -1 && instruction > sendImage && context > instruction && branch > context
        && modelPicker > branch && chatParams > modelPicker, 'the tool strip keeps the fixed order');
    assert.ok(at('aria-label="状态栏坞"') > chatParams, 'the dock entry trails the fixed order');
    // The popover anchors to the whole strip, not the button's wrapper: on
    // narrow screens the wrapper's right edge left-clipped the panel.
    assert.match(composer, /<\/div>\s*\n\s*<!-- The popover anchors to the whole strip[\s\S]*?-->\s*\n\s*<model-picker-popover><\/model-picker-popover>/);
    // 自动生图 left the strip for the chat top bar (its comment mentions the
    // move; the button itself must be gone).
    assert.doesNotMatch(composer, /toggleAutoImageGen/, 'the strip no longer hosts 自动生图');
    const headerAt = indexHtml.indexOf('class="relative h-12 flex items-center justify-between px-4 pointer-events-auto"');
    const autoImageGen = indexHtml.indexOf('aria-label="自动生图开关"');
    const worldInfoAt = indexHtml.indexOf('@click="currentView = \'worldinfo\'"');
    assert.ok(headerAt > -1 && autoImageGen > headerAt && worldInfoAt > autoImageGen,
        '自动生图 sits in the chat header, ahead of 世界书');
    assert.ok(!indexHtml.includes('<chat-params-button>'), '对话设置 no longer mounts from the header');
    assert.match(indexHtml, /@click="toggleAutoImageGen" :disabled="imageGenUnavailable"/, 'the header toggle binds the root setup');
});

test('the composer tool strip hosts 对话设置 with the former quick-settings controls', async () => {
    const [params, app] = await Promise.all([
        read('../src/components/chat/ChatParamsButton.vue'),
        read('../src/modules/app.mjs')
    ]);
    // The panel: temperature slider, four toggles and the per-card dock switch.
    assert.match(params, /const params = inject\("chatParams"\);/);
    assert.doesNotMatch(params, /inject\("appContext"/, 'the panel never injects the whole appContext');
    assert.match(params, /v-model\.number="params\.settings\.temperature" type="range" min="0"\s*\n\s*max="1" step="0\.01"/);
    assert.match(params, /class="range-pill" :style="\{ '--fill': \(Number\(params\.settings\.temperature \|\| 0\) \* 100\) \+ '%' \}"/,
        'temperature rides the same pill slider as 思考强度');
    for (const [model, label] of [['stream', '流式输出'], ['immersiveMode', '沉浸模式'], ['showLatestUsageBar', '最新用量'], ['styleFilterEnabled', '文风过滤']]) {
        assert.match(params, new RegExp(`v-model="params\\.settings\\.${model}"[\\s\\S]*?aria-label="${label}"`), `${label} binds settings.${model}`);
    }
    // No inner cards: spacing separates the sections on the panel surface.
    assert.match(params, /class="absolute bottom-full right-0 mb-14 z-50 w-\[min\(17\.5rem,calc\(100vw_-_1\.5rem\)\)\] pointer-events-auto transform-gpu origin-bottom-right"/,
        'the panel raises upwards from the tool strip, capped by the viewport');
    assert.doesNotMatch(params, /rounded-xl border border-gray-200 bg-white/, 'no bordered cards inside the panel');
    assert.match(params, /class="quick-popover-surface border border-gray-200/, 'it uses the opaque popover surface');
    assert.match(params, /title="对话设置" aria-label="对话设置"/);
    assert.match(params, /'text-primary-600' : 'text-gray-500 hover:text-gray-700'/, 'the opener reads as a tool-strip button');
    // No close button in the corner: a press outside or the back key closes it.
    assert.doesNotMatch(params, /关闭对话设置/);
    // A press anywhere else closes it; the back key closes it before leaving.
    assert.match(params, /document\.addEventListener\('pointerdown', onPointerDown, true\);/);
    assert.match(params, /if \(root\.value\.contains\(event\.target\)\) return;\s*open\.value = false;/);
    assert.match(params, /registerPageOverlay\(\[\(\) => open\.value, \(\) => \{ open\.value = false; \}\]\)/);
    // app.mjs provides the narrowed context; the component itself is registered
    // where it now mounts — MessageInput's SFC template (the root component's
    // map never reached SFC templates, 2026-12-27).
    assert.match(app, /provide\("chatParams", Vue\.reactive\(\{ settings, dockSettingVisible: statusDock\.statusDockSettingVisible, dockEnabled: statusDock\.statusDockEnabled, toggleDock: statusDock\.toggleStatusDock \}\)\);/);
    assert.doesNotMatch(app, /ChatParamsButton/, 'app.mjs no longer registers it for the root template');
    const composerDecl = await read('../src/components/chat/MessageInput.vue');
    assert.match(composerDecl, /import ChatParamsButton from "\.\/ChatParamsButton\.vue";/);
    assert.match(composerDecl, /components: \{ ModelPickerPopover, ChatParamsButton \}/);
});
