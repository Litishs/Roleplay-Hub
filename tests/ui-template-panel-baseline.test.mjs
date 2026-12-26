// UI template panels on the host theme (2026-12-26, device findings): a
// sandboxed panel document must declare the host's colour scheme to stay
// transparent on the Android WebView, a one-line panel must not sit at the
// iframe default height, and a theme flip must rebuild only sandboxed panels.
//
// happy-dom provides the DOM globals (MutationObserver included); the module
// under test captures window.document at load, so every import is dynamic and
// follows the registration (same as component-mount.test.mjs).
import assert from 'node:assert/strict';
import test from 'node:test';
import { GlobalRegistrator } from '@happy-dom/global-registrator';

// happy-dom's GlobalRegistrator replaces the global timers with Window-level
// ones that lack `.unref()`, which some Node tooling calls. Preserve the Node
// originals and restore them right after registration.
const nodeTimers = {
    setTimeout: globalThis.setTimeout,
    clearTimeout: globalThis.clearTimeout,
    setInterval: globalThis.setInterval,
    clearInterval: globalThis.clearInterval,
    queueMicrotask: globalThis.queueMicrotask
};
// The origin matters: the document builder resolves the frame's jQuery URL
// against location.href, which needs a real page URL (Capacitor's https://localhost).
// Script loading is off in this environment; let the frames' jQuery tag settle
// quietly instead of printing a disabled-load error for every rebuild.
GlobalRegistrator.register({ url: 'https://localhost/', settings: { handleDisabledFileLoadingAsSuccess: true } });
Object.assign(globalThis, nodeTimers);

const { buildExecutableHtmlDocument, EXECUTABLE_FRAME_MIN_REPORT, EXECUTABLE_FRAME_SANDBOX } = await import('../src/modules/utils.mjs');
const { UiTemplateFrame, UiTemplateFrameUtil } = await import('../src/modules/ui-template-frame.mjs');
const { mount } = await import('@vue/test-utils');

// Mutation records are delivered after the current task; a few timer turns
// cover that without depending on how happy-dom schedules them.
const settle = async (rounds = 4) => {
    for (let round = 0; round < rounds; round++) await new Promise((resolve) => setTimeout(resolve, 0));
};
const setTheme = (theme) => document.documentElement.setAttribute('data-theme', theme);

const CARD_BASELINE = 'html,body{background:#ffffff;color:#111827;}';
const PANEL_BASELINE = 'html,body{background:transparent;color:#111827;}';
const DARK_PANEL_BASELINE = 'html,body{background:transparent;color:#f5f5f5;color-scheme:dark;}';
const SCRIPTED = '<div>status</div><script>document.body.dataset.ran = "yes";</script>';
const PLAIN = '<div>status</div>';

const mountPanel = (html) => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const wrapper = mount(UiTemplateFrame, { props: { html }, attachTo: host });
    const dispose = () => {
        wrapper.unmount();
        host.remove();
    };
    return { wrapper, host, dispose, frame: () => host.querySelector('iframe.executable-html-frame') };
};

test('the panel baseline follows the option and cards keep their white page', () => {
    const card = buildExecutableHtmlDocument(PLAIN);
    assert.ok(card.includes(CARD_BASELINE), 'a card is a light page of its own');
    assert.ok(!card.includes('color-scheme'), 'a card does not declare a scheme');
    assert.ok(!card.includes('background:transparent'), 'a card is never transparent');

    const panel = buildExecutableHtmlDocument(PLAIN, { transparentBaseline: true });
    assert.ok(panel.includes(PANEL_BASELINE), 'a panel on a light host keeps its transparent baseline');
    assert.ok(!panel.includes('color-scheme'), 'a light panel states no scheme');

    const darkPanel = buildExecutableHtmlDocument(PLAIN, { transparentBaseline: true, dark: true });
    assert.ok(darkPanel.includes(DARK_PANEL_BASELINE), 'a panel on a dark host declares the dark scheme with a light text colour');
    assert.ok(!darkPanel.includes(PANEL_BASELINE), 'the light panel baseline is replaced, not appended');
    assert.ok(!darkPanel.includes(CARD_BASELINE), 'a dark panel is still transparent, not white');

    const darkCard = buildExecutableHtmlDocument(PLAIN, { dark: true });
    assert.ok(darkCard.includes(CARD_BASELINE), 'dark alone does not touch the card baseline');
    assert.ok(!darkCard.includes('color-scheme'), 'dark alone declares no scheme');
});

test('the panel baseline comes first, so a template can still override it', () => {
    const own = '<style>body{background:#123;color:#abc}</style><div>own colours</div>';
    const darkPanel = buildExecutableHtmlDocument(own, { transparentBaseline: true, dark: true });
    const baselineAt = darkPanel.indexOf(DARK_PANEL_BASELINE);
    const ownAt = darkPanel.indexOf('body{background:#123;color:#abc}');
    assert.ok(baselineAt >= 0 && ownAt > baselineAt, 'the template rule follows the baseline in document order');
    assert.ok(!DARK_PANEL_BASELINE.includes('!important'), 'the baseline never outranks a template rule');
});

test('the shared empty-report floor is 24 and is the panel mount height', () => {
    assert.equal(EXECUTABLE_FRAME_MIN_REPORT, 24);
    const frame = UiTemplateFrameUtil.buildUiTemplateSandboxIframe(SCRIPTED, false);
    assert.equal(frame.style.height, '24px', 'a panel starts at the floor instead of the 150px iframe default');
    assert.equal(frame.getAttribute('sandbox'), EXECUTABLE_FRAME_SANDBOX, 'the sandbox literal is untouched');
    assert.ok(!/allow-same-origin/.test(frame.getAttribute('sandbox')), 'the panel stays cross-origin to the host');
    assert.equal(frame.className, 'w-full block executable-html-frame', 'the lifecycle pool still recognises the frame');
});

test('a sandboxed panel is built for the host theme at mount time', () => {
    setTheme('light');
    assert.ok(!UiTemplateFrameUtil.buildUiTemplateSandboxIframe(SCRIPTED).getAttribute('srcdoc').includes('color-scheme'));
    setTheme('dark');
    assert.ok(UiTemplateFrameUtil.buildUiTemplateSandboxIframe(SCRIPTED).getAttribute('srcdoc').includes('color-scheme:dark'), 'dark host by default');
    assert.ok(!UiTemplateFrameUtil.buildUiTemplateSandboxIframe(SCRIPTED, false).getAttribute('srcdoc').includes('color-scheme'), 'an explicit light request wins');
    setTheme('light');
    assert.ok(UiTemplateFrameUtil.buildUiTemplateSandboxIframe(SCRIPTED, true).getAttribute('srcdoc').includes('color-scheme:dark'), 'an explicit dark request wins');
});

test('a theme flip rebuilds a sandboxed panel with the matching scheme', async (t) => {
    setTheme('light');
    const panel = mountPanel(SCRIPTED);
    t.after(() => { panel.dispose(); setTheme('light'); });
    assert.equal(panel.frame().style.height, '24px', 'mounted at the floor');
    assert.ok(!panel.frame().getAttribute('srcdoc').includes('color-scheme'), 'a light host gets a light panel');

    const lightFrame = panel.frame();
    setTheme('dark');
    await settle();
    assert.notEqual(panel.frame(), lightFrame, 'the frame is rebuilt');
    assert.equal(lightFrame.isConnected, false, 'the old frame leaves the document');
    assert.ok(panel.frame().getAttribute('srcdoc').includes('color-scheme:dark'), 'a dark host gets a dark-scheme panel');
    assert.ok(panel.frame().getAttribute('srcdoc').includes('color:#f5f5f5'), 'with the light text colour');
    assert.equal(panel.host.querySelectorAll('iframe').length, 1, 'exactly one frame remains');

    setTheme('light');
    await settle();
    assert.ok(!panel.frame().getAttribute('srcdoc').includes('color-scheme'), 'back to a light panel');
});

test('rewriting the same theme does not rebuild a panel', async (t) => {
    setTheme('dark');
    const panel = mountPanel(SCRIPTED);
    t.after(() => { panel.dispose(); setTheme('light'); });
    const frame = panel.frame();
    setTheme('dark');
    await settle();
    assert.equal(panel.frame(), frame, 'the same frame stays');
});

test('a script-free panel survives a theme flip untouched', async (t) => {
    setTheme('light');
    const panel = mountPanel('<div class="line"><input value=""></div>');
    t.after(() => { panel.dispose(); setTheme('light'); });
    const host = panel.host.querySelector('.ui-template-frame-host');
    assert.ok(host.shadowRoot, 'the script-free panel lives in a shadow root');
    assert.equal(panel.host.querySelector('iframe'), null, 'no frame for a script-free panel');
    const input = host.shadowRoot.querySelector('input');
    const root = host.shadowRoot;
    input.value = 'typed by the user';

    setTheme('dark');
    await settle();
    assert.equal(host.shadowRoot, root, 'the shadow root is not replaced');
    assert.equal(host.shadowRoot.querySelector('input'), input, 'the same input stays');
    assert.equal(input.value, 'typed by the user', 'what the user typed is kept');
    assert.equal(panel.host.querySelector('iframe'), null, 'still no frame');
});

test('an html change still rebuilds the panel in the current theme', async (t) => {
    setTheme('light');
    const panel = mountPanel(PLAIN);
    t.after(() => { panel.dispose(); setTheme('light'); });
    assert.equal(panel.host.querySelector('iframe'), null, 'a script-free html renders in the shadow root');
    setTheme('dark');
    await settle();
    assert.equal(panel.host.querySelector('iframe'), null, 'a theme flip alone does not change the render path');

    await panel.wrapper.setProps({ html: SCRIPTED });
    assert.ok(panel.frame(), 'the new html takes the sandbox path');
    assert.ok(panel.frame().getAttribute('srcdoc').includes('color-scheme:dark'), 'in the theme current at that moment');
});

test('a panel that leaves the sandbox path is no longer rebuilt on a theme flip', async (t) => {
    setTheme('light');
    const panel = mountPanel(SCRIPTED);
    t.after(() => { panel.dispose(); setTheme('light'); });
    assert.ok(panel.frame(), 'starts on the sandbox path');

    await panel.wrapper.setProps({ html: '<div class="line"><input value=""></div>' });
    const host = panel.host.querySelector('.ui-template-frame-host');
    const root = host.shadowRoot;
    assert.ok(root, 'the new html takes the shadow path');
    assert.equal(panel.host.querySelector('iframe'), null, 'the frame is gone');
    // A rebuild keeps the same shadow root but replaces its content, so the
    // input itself has to be compared.
    const input = root.querySelector('input');

    setTheme('dark');
    await settle();
    assert.equal(host.shadowRoot, root, 'a theme flip leaves the shadow panel alone');
    assert.equal(root.querySelector('input'), input, 'down to the same input');
    assert.equal(panel.host.querySelector('iframe'), null, 'no frame comes back');
});

test('unmounting a panel releases its theme subscription', async () => {
    setTheme('light');
    const panel = mountPanel(SCRIPTED);
    // Count the release through the handle the component stored, so a
    // beforeUnmount that forgets the handle without calling it is caught.
    const release = panel.wrapper.vm._stopThemeWatch;
    let released = 0;
    panel.wrapper.vm._stopThemeWatch = () => {
        released += 1;
        release();
    };
    panel.dispose();
    assert.equal(released, 1, 'the subscription is released exactly once');
    assert.equal(panel.wrapper.vm._stopThemeWatch, null, 'the handle is dropped');
    setTheme('dark');
    await settle();
    assert.equal(panel.host.isConnected, false, 'a later theme flip has nothing left to rebuild');
});
