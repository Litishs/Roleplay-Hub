import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), 'utf8');

test('UI template blocks render via <ui-template-frame> instead of raw v-html', async () => {
  const html = await read('index.html');
  const messageList = await read('src/components/chat/MessageList.vue');
  const uiTemplateEditor = await read('src/components/worldinfo/UiTemplateEditorModal.vue');

  assert.match(html, /<message-list><\/message-list>/);
  assert.match(messageList, /<ui-template-frame :html="html"><\/ui-template-frame>/);
  assert.match(uiTemplateEditor, /<ui-template-frame :html="renderEditingUiTemplatePreview\(\)"><\/ui-template-frame>/);
  assert.doesNotMatch(html, /ui-template-render" @click="handleUiTemplateClick"\s*v-html="html"/);
  assert.doesNotMatch(messageList, /ui-template-render" @click="handleUiTemplateClick"\s*v-html="html"/);
  assert.doesNotMatch(uiTemplateEditor, /ui-template-preview[\s\S]*?v-html="renderEditingUiTemplatePreview\(\)"/);
});

test('index.html loads Vite module entry point', async () => {
  const html = await read('index.html');
  assert.ok(html.includes('<script type="module" src="/src/main.js">'), 'Vite module entry should be present');
});

test('renderUiTemplateHtml returns plain template HTML, no iframe wrapper', async () => {
  // C7 moved the editor helpers to useUiTemplateState — the pin follows.
  const source = await read('src/composables/useUiTemplateState.mjs');

  assert.match(source, /const renderUiTemplateHtml = \(template\) => \{\s*if \(!template \|\| !template\.htmlTemplate\) return '';\s*const variables = template\.variableState \|\| \{\};\s*return renderUiTemplateString\(stripUiTemplateCodeFence\(template\.htmlTemplate\), variables\);/);
  assert.doesNotMatch(source, /renderUiTemplateHtml = \(template\) => \{[\s\S]*?<iframe/);
});

test('handleUiTemplateClick walks composedPath for data-slash inside shadow DOM', async () => {
  const source = await read('src/composables/useUiTemplateState.mjs');

  assert.match(source, /const handleUiTemplateClick = \(event\) => \{[\s\S]*?event\.composedPath \? event\.composedPath\(\) : \[event\.target\][\s\S]*?path\.find\(node => node\?\.getAttribute\?\.\('data-slash'\)\)/);
});

test('app.js registers UiTemplateFrame from window.RPHUiTemplateFrame', async () => {
  const source = await read('src/modules/app.mjs');

  assert.match(source, /UiTemplateFrame: UiTemplateFrame/);
});

test('script-bearing UI templates render inside the shared executable-frame sandbox (fail-closed)', async () => {
  // 2026-11-28 (audit #10): the main-window new Function execution is GONE.
  // Script-bearing templates render into the same sandboxed executable-html
  // iframe channel as character cards (same sandbox literal, same postMessage
  // channel, same html-frame-lifecycle pool); script-free templates keep the
  // zero-execution shadow-DOM path. There is no main-window fallback.
  const source = await read('src/modules/ui-template-frame.mjs');
  const utils = await read('src/modules/utils.mjs');

  // No main-window script execution surface may remain:
  for (const gone of ['new Function', 'createUiTemplateDocShim', 'runUiTemplateScripts',
    'runInlineHandler', 'instanceScopes', 'extractTopLevelNames', 'createInlineDelegate',
    'INLINE_EVENTS', 'shadowCleanup']) {
    assert.ok(!source.includes(gone), `the main-window execution remnant "${gone}" must not come back`);
  }

  // The sandboxed path joins the card channel, not a parallel one:
  assert.match(source, /import \{ EXECUTABLE_FRAME_MIN_REPORT, EXECUTABLE_FRAME_SANDBOX, buildExecutableHtmlDocument \} from '\.\/utils\.mjs';/);
  assert.match(source, /iframe\.setAttribute\('sandbox', EXECUTABLE_FRAME_SANDBOX\)/);
  assert.match(source, /iframe\.className = 'w-full block executable-html-frame'/);
  assert.match(source, /iframe\.srcdoc = buildExecutableHtmlDocument\(html, \{ transparentBaseline: true, dark: dark === true \}\)/);
  assert.ok(utils.includes('export const EXECUTABLE_FRAME_SANDBOX'), 'the sandbox literal is shared from utils.mjs');
  assert.ok(utils.includes('export const EXECUTABLE_FRAME_MIN_REPORT'), 'the empty-report floor is shared from utils.mjs');

  // 2026-12-26 (device findings): a panel mounts at the host's empty-report
  // floor instead of the 150px iframe default (a one-line panel reports ~22px,
  // under the floor, and its report is ignored on purpose), and its document
  // states the host's colour scheme — a child frame composites transparently
  // on the Android WebView only while its scheme equals the host's.
  assert.match(source, /iframe\.style\.height = `\$\{EXECUTABLE_FRAME_MIN_REPORT\}px`;/);
  assert.match(source, /import \{ isHostDarkTheme, subscribeHostTheme \} from '\.\/host-theme\.mjs';/);
  assert.match(source, /this\._stopThemeWatch = subscribeHostTheme\(\(\) => this\.rematchHostTheme\(\)\)/);
  assert.match(source, /if \(!this\._sandboxRendered \|\| this\._lastRenderedDark === isHostDarkTheme\(\)\) return;/);
  assert.match(source, /this\._stopThemeWatch\(\);\s*this\._stopThemeWatch = null;/);
  assert.match(utils, /dark \? 'html,body\{background:transparent;color:#f5f5f5;color-scheme:dark;\}' : 'html,body\{background:transparent;color:#111827;\}'/);

  // Routing: scripts → sandbox iframe; script-free → shadow DOM; the legacy
  // raw-iframe passthrough is kept.
  assert.match(source, /const hasScripts = split\.scripts\.some\(code => String\(code \|\| ''\)\.trim\(\)\)/);
  assert.match(source, /el\.appendChild\(buildUiTemplateSandboxIframe\(html, dark\)\)/);
  assert.match(source, /attachShadow\(\{ mode: 'open' \}\)/);
  assert.match(source, /if \(\/<iframe\[\\s>\]\/i\.test\(html\)\)/);

  // Shadow render utilities that remain:
  assert.match(source, /export \{ UiTemplateFrame, UiTemplateFrameUtil \};/);
  assert.match(source, /const splitUiTemplateHtml = \(html\) =>/);
  assert.match(source, /html,body selectors rewritten|rewriteRootSelectors|\.template-root/);

  // Fail-closed: parse failure abandons rendering entirely (no execution).
  assert.match(source, /console\.warn\('\[UI模板\] 模板解析失败', e\)/);
});

test('ui-template-frame keeps the shadow path free of IME bridges', async () => {
  const source = await read('src/modules/ui-template-frame.mjs');

  // captureInput=false 定案：Shadow DOM 输入不再需要任何 IME 代理桥。
  assert.doesNotMatch(source, /setupImeBridge/);
  assert.doesNotMatch(source, /_imeCleanup/);
  assert.doesNotMatch(source, /this\.teardownImeBridge\(\)/);
  assert.doesNotMatch(source, /setupIframeImeBridge/);
  assert.doesNotMatch(source, /IME_PROXY_ATTR/);
});

test('UI template sandbox frames rely on document teardown for timer cleanup', async () => {
  // G1 (timer/observer cleanup) was main-window machinery: with the whole
  // template document inside a sandboxed iframe, unmount/suspend destroys the
  // document and every timer/observer it created dies with it. No host-side
  // tracking may be reintroduced for the sandbox path.
  // No host-side tracking may be reintroduced for the sandbox path. (The one
  // observer a panel now keeps is not template tracking: host-theme.mjs watches
  // the <html data-theme> attribute so a panel can be rebuilt on a theme flip;
  // its behaviour is covered by tests/ui-template-panel-baseline.test.mjs.)
  const source = await read('src/modules/ui-template-frame.mjs');
  assert.ok(!source.includes('clearInterval'), 'no host-side timer tracking for sandboxed templates');
  assert.ok(!source.includes('MutationObserver'), 'no host-side observer tracking for sandboxed templates');
});

test('app.js tracks card iframe/shadow focus without IME proxy', async () => {
  const source = await read('src/modules/app.mjs');

  // Current implementation: shared external-focus state maintained by card
  // postMessage focus reports (iframeEditableFocused) plus a focusin/focusout
  // tracker for shadow-DOM inputs, collapsed into computeExternalFocus().
  // The old ensureIframeFocusTracker/IME-proxy design was removed.
  assert.match(source, /let iframeEditableFocused = false;/);
  assert.match(source, /const computeExternalFocus = \(\) =>/);
  assert.doesNotMatch(source, /setupIframeImeBridge/);
  assert.doesNotMatch(source, /IME_PROXY_ATTR/);
});

test('scripted-template warnings describe the sandbox iframe, not the legacy Shadow DOM path', async () => {
  // Phase 4 sandboxed scripted templates (executable-html iframe, same
  // channel as character cards). The user-facing warnings in the template
  // editor and the import confirm still described the pre-Phase-4
  // "Shadow DOM, unsandboxed" behavior — caught by the 2026-11-28 device
  // smoke test. These assertions force any future rendering-path change to
  // update both copies consciously.
  const editor = await read('src/components/worldinfo/UiTemplateEditorModal.vue');
  assert.match(editor, /模板面板将在隔离的沙箱 iframe 中渲染（与角色卡脚本同一机制）/);
  assert.doesNotMatch(editor, /不受沙箱隔离/);
  const dataIo = await read('src/composables/useDataIO.mjs');
  assert.match(dataIo, /模板面板将在隔离的沙箱 iframe 中渲染（与角色卡脚本同一机制）/);
  assert.doesNotMatch(dataIo, /不受沙箱隔离/);
});
