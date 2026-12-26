import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

test('regex-generated srcdoc frames are rebuilt as controlled executable frames', async () => {
  // 2026-08-29 (Phase 2.2): renderMarkdown moved to useTemplateRenderer
  const source = await readFile(new URL('../src/composables/useTemplateRenderer.mjs', import.meta.url), 'utf8');

  assert.match(source, /const sanitizeWithControlledSrcdocFrames = \(rawMarkup\) =>/);
  assert.match(source, /querySelectorAll\('iframe\[srcdoc\]'\)/);
  assert.match(source, /html: sourceFrame\.getAttribute\('srcdoc'\)/);
  assert.match(source, /Number\.parseFloat\(sourceFrame\.getAttribute\('height'\)/);
  assert.match(source, /data-rph-srcdoc-frame/);
  assert.match(source, /FORBID_TAGS: \[\.\.\.\(cleanConfig\.FORBID_TAGS \|\| \[\]\), 'iframe'\]/);
  assert.match(source, /placeholder\.replaceWith\(createIframe\(frameSource\.html, \{/);
  assert.match(source, /let html = sanitizeWithControlledSrcdocFrames\(marked\.parse\(processed\)\)/);
  assert.match(source, /const result = sanitizeWithControlledSrcdocFrames\(processed\)/);
});

test('controlled frames retain the app sandbox and lifecycle class', async () => {
  const source = await readFile(new URL('../src/modules/app.mjs', import.meta.url), 'utf8');

  assert.match(source, /iframe\.className = `w-full block executable-html-frame \$\{extraClass\}`/);
  // The shell must stay literally white: bg-white resolves through --bg-surface
  // since the theme-token wiring, which turns the frame dark and leaves the
  // author's light-themed card body unreadable (dark text on a dark frame).
  assert.match(source, /iframe\.style\.backgroundColor = '#ffffff'/);
  assert.doesNotMatch(source, /iframe\.className = `w-full bg-white/, 'the frame shell must not follow the theme');
  assert.match(source, /iframe\.setAttribute\('sandbox', htmlIframeSandbox\)/);
  assert.match(source, /iframe\.srcdoc = buildExecutableHtmlDocument\(rawHtml\)/);
  assert.match(source, /Math\.min\(1200, Math\.max\(240, requestedHeight\)\)/);
  assert.match(source, /const fixedHeight = hasFixedHeight && Number\.isFinite\(requestedHeight\)/);
  assert.match(source, /data-rph-fixed-height/);
});

test('card frames are cross-origin: the sandbox withholds same-origin and navigation escapes', async () => {
  // srcdoc 文档默认继承父文档的源；一旦同时给出 allow-scripts + allow-same-origin，
  // 沙箱就完全失效，卡片脚本可直达 parent 的 RPHStorage / Capacitor 插件桥。
  // 角色卡是以 PNG/JSON 在社区流转的外部输入，这三个标志必须保持缺席。
  // 2026-11-28 (audit #10): the literal lives in utils.mjs (EXECUTABLE_FRAME_SANDBOX)
  // and is shared with the UI-template sandbox so the two can never drift.
  const source = await readFile(new URL('../src/modules/app.mjs', import.meta.url), 'utf8');
  const utils = await readFile(new URL('../src/modules/utils.mjs', import.meta.url), 'utf8');
  const sandbox = utils.match(/export const EXECUTABLE_FRAME_SANDBOX = '([^']*)'/)?.[1];

  assert.ok(sandbox, 'EXECUTABLE_FRAME_SANDBOX should be a literal string');
  assert.ok(source.includes('const htmlIframeSandbox = EXECUTABLE_FRAME_SANDBOX;'), 'the card path uses the shared sandbox constant');
  assert.match(utils, /EXECUTABLE_FRAME_SANDBOX/);
  assert.doesNotMatch(sandbox, /allow-same-origin/);
  assert.doesNotMatch(sandbox, /allow-top-navigation/);
  assert.doesNotMatch(sandbox, /allow-popups-to-escape-sandbox/);
  assert.match(sandbox, /allow-scripts/);

  // 跨源之后宿主读不到 contentDocument/contentWindow.document，这些用法不得复活。
  assert.doesNotMatch(source, /contentWindow\.document/);
  assert.doesNotMatch(source, /iframe\.contentDocument/);
});

test('host validates every card frame message against a real frame window', async () => {
  const [app, utils] = await Promise.all([
    readFile(new URL('../src/modules/app.mjs', import.meta.url), 'utf8'),
    readFile(new URL('../src/modules/utils.mjs', import.meta.url), 'utf8')
  ]);

  // 卡片侧：高度/焦点/triggerSlash 一律经 postMessage 上报，不再碰 parent 和 frameElement。
  // 只看注入到卡片里的 shim 正文，免得断言被同文件的注释误伤。
  const shim = utils.slice(utils.indexOf('const scriptShim = `'), utils.indexOf('let content = rawHtml'));
  assert.ok(shim, 'scriptShim block should be locatable');
  assert.match(utils, /export const EXECUTABLE_FRAME_CHANNEL = 'rph-executable-frame'/);
  assert.match(shim, /window\.parent\.postMessage\(payload, '\*'\)/);
  assert.match(shim, /postToHost\(\{ type: 'height', value: newHeight \}\)/);
  assert.match(shim, /postToHost\(\{ type: 'focus', editable: true \}\)/);
  assert.match(shim, /postToHost\(\{ type: 'slash', command: String\(text\) \}\)/);
  assert.doesNotMatch(shim, /window\.parent\.triggerSlash/);
  assert.doesNotMatch(shim, /window\.frameElement/);

  // 2026-12-15（状态栏坞关坞缺陷）：宿主重建的帧可以走到 readyState complete
  // 却不触发 load 事件，只挂在 load 上的量高链永远不跑。shim 必须有不依赖
  // load 的定时重试。
  assert.match(shim, /setTimeout\(updateHeight, 60\)/);
  assert.match(shim, /setTimeout\(updateHeight, 300\)/);
  assert.match(shim, /setTimeout\(updateHeight, 1200\)/);
  assert.match(shim, /document\.addEventListener\('visibilitychange', updateHeight\)/);
  // 同日第二轮（维护者：「卡片在，内容是空的」）：测量本身不再等动画帧——不产帧
  // 的宿主（隐藏的标签页、被节流的预览面板）里 requestAnimationFrame 一次都不跳，
  // 等它的上报永远发不出去。updateHeight 先同步量一次，动画帧只补第二遍。
  assert.match(shim, /function measureHeight\(\) \{[\s\S]*?postToHost\(\{ type: 'height', value: newHeight \}\)/);
  assert.match(shim, /function updateHeight\(\) \{\s*measureHeight\(\);\s*if \(rafPending\) return;/);
  // 宿主可以在页面恢复可见时请卡片重量（remeasure），卡片只认这一种宿主消息。
  assert.match(utils, /export const EXECUTABLE_HOST_CHANNEL = 'rph-executable-host'/);
  assert.match(shim, /data\.source === \$\{JSON\.stringify\(EXECUTABLE_HOST_CHANNEL\)\} && data\.type === 'remeasure'\) updateHeight\(\)/);
  assert.match(app, /const remeasureExecutableFrames = \(\) =>/);
  assert.match(app, /frame\.contentWindow\.postMessage\(\{ source: EXECUTABLE_HOST_CHANNEL, type: 'remeasure' \}, '\*'\)/);
  assert.match(app, /document\.addEventListener\('visibilitychange', \(\) => \{\s*if \(!document\.hidden\) remeasureExecutableFrames\(\);/);

  // 宿主侧：先认通道，再把 event.source 反查回真实在树的卡片 iframe，查不到就丢弃。
  assert.match(app, /data\.source !== EXECUTABLE_FRAME_CHANNEL\) return/);
  assert.match(app, /const findExecutableFrameByWindow = \(sourceWindow\) =>/);
  assert.match(app, /if \(frame\.contentWindow === sourceWindow\) return frame/);
  assert.match(app, /const frame = findExecutableFrameByWindow\(event\.source\);\s*if \(!frame\) return;/);
  assert.match(app, /window\.addEventListener\('message', handleExecutableFrameMessage\)/);

  // 自报高度和注入指令都是不可信输入，必须封顶。
  assert.match(app, /Math\.min\(EXECUTABLE_FRAME_MAX_HEIGHT, Math\.round\(height\)\)/);
  assert.match(app, /\.slice\(0, EXECUTABLE_FRAME_MAX_SLASH_LENGTH\)/);
  assert.match(app, /if \(frame\.hasAttribute\('data-rph-fixed-height'\)\) return;/);

  // 空报（正文未解析完，恒 4px）不得落地：落地即 4px 死亡螺旋（帧不再渲染、
  // rAF 停摆、真报永远不发）。24 与坞侧 minFittedCardHeight 同语义。
  // 2026-12-26：下限常量搬到 utils.mjs，UI 模板面板的起始高度（ui-template-frame.mjs）
  // 与它取同一个值。
  assert.match(utils, /export const EXECUTABLE_FRAME_MIN_REPORT = 24/);
  assert.match(app, /import \{[^}]*\bEXECUTABLE_FRAME_MIN_REPORT\b[^}]*\} from '\.\/utils\.mjs';/);
  assert.doesNotMatch(app, /const EXECUTABLE_FRAME_MIN_REPORT =/, 'the floor is defined once, in utils.mjs');
  assert.match(app, /if \(height < EXECUTABLE_FRAME_MIN_REPORT\) return;/);
});

test('the full app context is not published to window in release builds', async () => {
  const source = await readFile(new URL('../src/modules/app.mjs', import.meta.url), 'utf8');

  assert.match(source, /if \(import\.meta\.env\?\.DEV\) window\.__RPH__ = __ctx;/);
  // 工坊页（第一方同源 iframe）仍依赖 window.parent.RPHStorage，这条不能一起砍掉。
  assert.match(source, /window\.RPHStorage = RPHStorage;/);
});

test('HTML card detection covers common block tags in fenced code blocks', async () => {
  // 2026-08-29 (Phase 2.2): HTML block detection moved to useTemplateRenderer
  const source = await readFile(new URL('../src/composables/useTemplateRenderer.mjs', import.meta.url), 'utf8');

  assert.match(source, /const htmlBlockStartPattern = /);
  assert.match(source, /section\|article\|aside\|header\|footer\|nav\|main\|form\|fieldset\|ul\|ol\|li/);
  assert.match(source, /const matchesHtmlBlockStart = \(text\) => htmlBlockStartPattern\.test\(String\(text \|\| ''\)\)/);
  assert.match(source, /matchesHtmlBlockStart\(blockContent\)/);
  assert.match(source, /const startsWithBlockHtml = matchesHtmlBlockStart\(trimmed\)/);
  assert.match(source, /const looksLikeHtml = matchesHtmlBlockStart\(rawHtml\)/);
  assert.match(source, /const rawHtml = p\.textContent \|\| ''/);
});
