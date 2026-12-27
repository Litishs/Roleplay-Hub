// Status dock wiring contracts. The pure rules are covered by
// tests/status-dock-logic.test.mjs; this file pins how the pieces are joined:
// the card-level preference key, the renderer's docked entry point, the log and
// composer entry points, the sheet component, and the app.mjs glue.

import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const read = (relativePath) => readFile(new URL(`../${relativePath}`, import.meta.url), 'utf8').then(s => s.replace(/\r\n/g, '\n'));

const app = await read('src/modules/app.mjs');
const indexHtml = await read('index.html');
const renderer = await read('src/composables/useTemplateRenderer.mjs');
const dockLogic = await read('src/modules/status-dock.mjs');
const dockComposable = await read('src/composables/useStatusDock.mjs');
const runtimeSource = await read('src/composables/useUiTemplateRuntime.mjs');
const sheet = await read('src/components/chat/StatusDockSheet.vue');
const messageList = await read('src/components/chat/MessageList.vue');
const messageInput = await read('src/components/chat/MessageInput.vue');
// 2026-12-26: the per-card switch left the composer's quick settings for 对话设置.
const chatParams = await read('src/components/chat/ChatParamsButton.vue');
const cardOps = await read('src/composables/useCardOperations.mjs');
const styles = await read('assets/css/styles.css');
const policy = await read('src/modules/runtime-policy.mjs');

// --- T1: the card-level preference key -------------------------------------

test('T1: the card-level preference is a registered character key, used under that one name', async () => {
    const { CHARACTER_KEYS } = await import('../src/modules/scoped-keys.mjs');
    assert.ok(CHARACTER_KEYS.includes('view_prefs'), 'view_prefs must be reaped with its card');
    assert.ok(dockComposable.includes("const VIEW_PREFS_KEY = 'view_prefs';"));
    assert.ok(dockComposable.includes('getScopedStoredValue(VIEW_PREFS_KEY, uuid)'));
    assert.ok(dockComposable.includes('setScopedStoredValue(VIEW_PREFS_KEY, char.uuid, prefs, { clone: false })'));
    assert.ok(dockComposable.includes('setScopedStoredValue(VIEW_PREFS_KEY, copyUuid, prefs, { clone: false })'));
    // Keyed by the card and nothing else: every branch of a card shares the switch.
    assert.ok(!dockComposable.includes('getStoryBranchScopeId'));
    // The preference never rides on the card object, which the editor replaces whole.
    assert.ok(!/char\.statusDock|character\.statusDock|\.statusDock\s*=\s*[^=]/.test(dockComposable));
});

// --- T2 / T3: the renderer's two entry points -------------------------------

test('T2: the renderer lifts exactly the three model-written document kinds out of the text', () => {
    assert.ok(renderer.includes('const renderMarkdownInternal = (text, role, skipRegex, cacheable, sink)'));
    // 2026-12-16, the maintainer's call ("不收"): only what the model itself
    // wrote is lifted. A display regex can write a whole page into the log (a
    // card's opening console); that page is the card author's inline UI and
    // stays in the log, rendering exactly as it does without the dock. So
    // every lift site is gated on the text BEFORE the regex pass.
    const gateAt = renderer.indexOf('const modelWroteDoc =');
    const regexAt = renderer.indexOf('processed = skipRegex ? processed : processRegex(');
    assert.ok(regexAt > 0 && regexAt < gateAt, 'the gate is computed from the raw text, after the regex pass produced `processed`');
    assert.ok(renderer.includes('const rawTrimmed = text.trim();'));
    assert.ok(renderer.includes('const modelWroteDoc = !!skipRegex || htmlDocPattern.test(rawTrimmed);'));
    assert.ok(renderer.includes("const modelWroteMarkup = !!skipRegex || rawTrimmed.includes('```') || /<[a-zA-Z!/]/.test(rawTrimmed);"));
    // a whole HTML document
    assert.ok(renderer.includes('                if (sink && modelWroteDoc) {\n                    sink.push(htmlContent);'));
    // a fenced block that is (or looks like) HTML
    assert.ok(renderer.includes('                            if (sink && modelWroteMarkup) {\n                                // Docked: the block leaves the text and becomes a card source.\n                                preTag.parentNode.removeChild(preTag);\n                                sink.push(rawHtml);'));
    // a page that markdown had escaped into a paragraph
    assert.ok(renderer.includes('                            if (sink && modelWroteMarkup) {\n                                p.parentNode.removeChild(p);\n                                sink.push(rawHtml);'));
    // exactly three lift sites, none keyed on the sink alone
    assert.equal((renderer.match(/sink\.push\(/g) || []).length, 3);
    assert.equal((renderer.match(/if \(sink\) \{\n/g) || []).length, 0);
    // a regex-made document is the body itself: never flagged as "nothing but a card"
    assert.ok(renderer.includes('if (sink) return finishDocked(cacheKey, resultHtml, modelWroteDoc && !preText.trim() && !postText.trim(), cacheable);'));
    // the scripted blocks the display-regex pass produces are not docked
    const start = renderer.indexOf('// 3. Detect inline scripts in divs');
    const complex = renderer.slice(start, renderer.indexOf('if (modified) {', start));
    assert.ok(complex.includes('createIframe(rawHtml)'), 'the scripted-block branch still renders inline');
    assert.ok(!complex.includes('sink'), 'the scripted-block branch must not feed the dock');
    // a docked body that showed nothing but its cards is flagged, styles are not content
    assert.ok(renderer.includes("probe.querySelectorAll('style, script').forEach((node) => node.remove());"));
    assert.ok(renderer.includes('if (sink) return finishDocked(cacheKey, result, !bodyHasVisibleContent(doc.body), cacheable);'));
});

test('T3: the inline entry point keeps its contract: same signature, a string out', () => {
    assert.ok(renderer.includes("const renderMarkdown = (text, role = 'assistant', skipRegex = false, cacheable = true) =>"));
    assert.ok(renderer.includes('renderMarkdownInternal(text, role, skipRegex, cacheable, null)'));
    assert.ok(renderer.includes("const renderMarkdownDocked = (text, role = 'assistant', skipRegex = false, cacheable = true) =>"));
    // one cache for both shapes; a caller meeting the other shape re-renders
    assert.ok(renderer.includes("if (sink ? (cached && typeof cached === 'object') : typeof cached === 'string') return cached;"));
    // while the dock shows the cards they no longer widen the bubble
    assert.ok(renderer.includes('const cardsDocked = !!(deps.statusDockActive && deps.statusDockActive());'));
    assert.ok(renderer.includes('|| (!cardsDocked && ('));
});

// --- T4: the log ------------------------------------------------------------

test('T4: the log hands a reply\'s cards to the dock only while the dock is on for the card', () => {
    // the two panel blocks and their two pending placeholders are gated on the dock being off
    assert.equal(
        (messageList.match(/<div v-if="!statusDockEnabled && msg\.role === 'assistant' && (?:msg\.uiTemplateBlocks|uiTemplateUpdateStatus\.state === 'running')/g) || []).length,
        4,
    );
    // the inline text branch is untouched and the docked branch sits beside it
    assert.ok(messageList.includes('<div v-if="!statusDockEnabled" class="markdown-body"'));
    assert.ok(messageList.includes('v-html="renderMarkdown(processMainContent(parseMessageCot(msg).main, false).text, msg.role, false, !isMessageThinkingOrRunning(msg))"'));
    assert.ok(messageList.includes('v-html="statusDockMainHtml(msg, false)"'));
    assert.ok(messageList.includes('v-else-if="statusDockEnabled"'));
    assert.ok(messageList.includes('v-html="statusDockMainHtml(msg, true)"'));
    // the "building UI" spinner belongs to the inline card; the dock shows its own
    assert.ok(messageList.includes('<div v-if="!statusDockEnabled && processMainContent(parseMessageCot(msg).main, true).showSpinner"'));
    // the failure strip with its retry stays in the log
    const strip = messageList.slice(messageList.indexOf('uiTemplateUpdateStatus.state === \'error\' && uiTemplateUpdateStatus.targetMessageId === msg.id'));
    assert.ok(strip.includes('updateUiTemplatesFromChat({ manual: true, targetMessageId: msg.id })'));
    // the helper reads the same cached docked render the dock reads
    assert.ok(messageList.includes('ctx.renderMarkdownDocked(text, msg.role, false, !streaming)'));
    assert.ok(messageList.includes('statusDockMainHtml, statusDockMainHasBody, statusDockFloorHasCards };'));
});

// --- T5: the composer -------------------------------------------------------

test('T5: the composer carries the dock entry and the per-card switch', () => {
    // 2026-12-14, the maintainer's call: one entry point, in the tool strip.
    // The button is resident while this card has cards to tuck away (or the
    // dock on — statusDockSettingVisible); the first tap turns the dock on for
    // the card, after that it opens and collapses the sheet. The name-row
    // toggle is gone; the off switch lives behind 对话设置 in the chat top bar
    // (it lived in the composer's quick settings until 2026-12-26).
    // 2026-12-15: a 500ms hold on the entry turns the dock off for the card
    // (maintainer's report: with the name-row toggle gone, quick settings was
    // the only off path, buried two taps deep — the enabled state had no
    // discoverable exit on the chat surface). The hold is slop-guarded, its
    // completion sets a flag that swallows the following click, and the
    // 对话设置 switch stays as the second off path.
    assert.ok(messageInput.includes('<button v-if="statusDockSettingVisible" type="button"'));
    assert.ok(messageInput.includes('@click="onStatusDockEntryClick"'));
    assert.ok(messageInput.includes('@pointerdown="onStatusDockEntryPointerDown"'));
    assert.ok(messageInput.includes('@contextmenu.prevent'));
    assert.ok(messageInput.includes('const STATUS_DOCK_OFF_HOLD_MS = 500;'));
    assert.ok(messageInput.includes('const STATUS_DOCK_HOLD_SLOP_PX = 10;'));
    assert.ok(messageInput.includes('ctx.toggleStatusDock();'));
    assert.ok(messageInput.includes("'已关闭状态栏坞，卡片回到正文'"), 'the hold confirms the off with a toast');
    assert.ok(messageInput.includes("'状态栏坞已开启，长按按钮可关闭'"), 'the enable toast teaches the way back out');
    assert.ok(messageInput.includes('if (statusDockHoldFired.value) { statusDockHoldFired.value = false; return; }'),
        'a completed hold must swallow the click that follows it');
    // the tap is never a second toggle: once on, the entry only opens/collapses
    assert.equal(messageInput.includes("@click=\"statusDockEnabled ? toggleStatusDockSheet() : toggleStatusDock()\""), false,
        'the click is routed through the hold-aware handler, not a bare ternary');
    assert.ok(messageInput.includes(":title=\"!statusDockEnabled ? '开启这张卡的状态栏坞' : (statusDockOpen ? '收起状态栏坞' : '打开状态栏坞（长按关闭）')\""));
    assert.ok(messageInput.includes(':aria-pressed="statusDockEnabled ? \'true\' : \'false\'"'));
    assert.ok(messageInput.includes('v-if="statusDockEntryDot" class="status-dock-entry-dot"'));
    assert.ok(chatParams.includes('<label v-if="params.dockSettingVisible"'));
    assert.ok(chatParams.includes('class="status-dock-badge">实验性</span>状态栏坞'));
    assert.ok(chatParams.includes('@change="params.toggleDock()"'));
    assert.ok(chatParams.includes('aria-label="状态栏坞"'));
    assert.ok(chatParams.includes('只对这张卡生效'), 'the copy must say the switch is per card');
    // The composer itself carries no dock switch any more: its own off path is the hold.
    assert.equal(messageInput.includes('<label v-if="statusDockSettingVisible"'), false, 'the switch left the composer');
    assert.equal(messageInput.includes('@change="toggleStatusDock()"'), false, 'no second dock toggle stays in the composer');
    // the name-row toggle is gone, and nothing in the log writes the switch any more
    assert.equal((messageList.match(/status-dock-row-toggle/g) || []).length, 0, 'the name-row toggle is removed');
    assert.equal(messageList.includes('toggleStatusDock()'), false, 'the log no longer toggles the dock');
    assert.equal(dockComposable.includes('statusDockShowsFloor'), false, 'the row marker helper is gone with it');
    assert.equal((styles.match(/\.status-dock-row-toggle/g) || []).length, 0, 'its styles are gone');
});

// --- T6: app.mjs glue -------------------------------------------------------

test('T6: app.mjs builds the dock once, spreads it into the context and lets the back button close it', () => {
    assert.ok(app.includes("import StatusDockSheet from '../components/chat/StatusDockSheet.vue';"));
    assert.ok(app.includes("import { useStatusDock } from '../composables/useStatusDock.mjs';"));
    assert.equal(app.split('useStatusDock(').length - 1, 1, 'exactly one composable call per setup()');
    assert.ok(app.includes('const statusDock = useStatusDock({'));
    assert.ok(app.includes('statusDockActive: () => statusDock.statusDockEnabled.value'));
    assert.ok(app.includes('getMainText: (msg) => processMainContent(parseMessageCot(msg).main, false).text'));
    assert.ok(app.includes('            ...statusDock,'));
    // a plain stream carries no flag on the message: the reply being received marks its floor pending
    assert.ok(app.includes('            isRemoteGenerating,\n            isReceiving,\n            isMessageThinkingOrRunning,'));
    // a floor outside the log's render window is reached with the log's own window loaders
    assert.ok(app.includes('            loadEarlierChatMessages,\n            loadLaterChatMessages,\n            getMainText: (msg) =>'));
    assert.ok(app.includes('renderMarkdown, messageUsesWideLayout, parseCot, renderMarkdownDocked,'));
    // back button: one press closes the sheet, before any view change
    const stackEntry = '[() => statusDock.statusDockOpen.value, () => statusDock.closeStatusDockSheet()],';
    assert.ok(app.includes(stackEntry));
    const stackIndex = app.indexOf(stackEntry);
    const backIndex = app.indexOf("nativeApp.addListener('backButton'");
    assert.ok(stackIndex > 0 && stackIndex < backIndex, 'the stack entry is declared before the back listener');
    // the dock is built after every state ref it reads
    const buildIndex = app.indexOf('const statusDock = useStatusDock({');
    for (const declaration of ['const activeStoryBranchId = ref(', 'const createExecutableHtmlIframe = ', 'const getScopedStoredValue = ']) {
        assert.ok(app.indexOf(declaration) < buildIndex, `${declaration} must precede the dock`);
    }
});

test('T6b: the sheet is registered in both casing forms and mounted between the log and the composer', () => {
    assert.ok(app.includes('ConversationList, StatusDockSheet,'));
    assert.ok(app.includes("'status-dock-sheet': StatusDockSheet,"));
    const tag = '<status-dock-sheet></status-dock-sheet>';
    const at = indexHtml.indexOf(tag);
    assert.ok(at > 0, 'mounted');
    assert.ok(at > indexHtml.indexOf('<message-list></message-list>'), 'after the log');
    assert.ok(at < indexHtml.indexOf('<message-input></message-input>'), 'before the composer');
    assert.ok(indexHtml.includes('<symbol id="icon-status-dock"'));
});

test('T6c: a panel\'s template name is stored next to its markup', () => {
    // C8 moved attachUiTemplateBlocksToLastAssistant to useUiTemplateRuntime.
    const attach = runtimeSource.slice(
        runtimeSource.indexOf('const attachUiTemplateBlocksToLastAssistant ='),
        runtimeSource.indexOf('const buildUiTemplateStateAtTurn'),
    );
    assert.ok(attach.includes("name: template.name || ''"));
    assert.ok(attach.includes('topNames: topPanels.map(panel => panel.name)'));
    assert.ok(attach.includes('bottomNames: bottomPanels.map(panel => panel.name)'));
    assert.ok(attach.includes('updatedAt: Date.now()'));
    // names stay index-aligned with the markup they label
    assert.ok(attach.includes('.filter(panel => panel.html)'));
});

// --- T7: card switch and copies ---------------------------------------------

test('T7: the view preference is read ahead of a switch and copied with a fresh-start copy', () => {
    assert.ok(cardOps.includes('        preloadCardViewPrefs,\n        copyCardViewPrefs,\n    } = deps;'));
    assert.ok(cardOps.includes('const viewPrefsReady = preloadCardViewPrefs ? preloadCardViewPrefs(char) : null;'));
    assert.ok(cardOps.includes('if (viewPrefsReady) await viewPrefsReady;'));
    const switchStart = cardOps.indexOf('const viewPrefsReady = preloadCardViewPrefs');
    const switchEnd = cardOps.indexOf('currentCharacterIndex.value = index;');
    assert.ok(switchStart > 0 && switchStart < switchEnd, 'the preference is in hand before the card becomes current');
    const duplicate = cardOps.slice(
        cardOps.indexOf('const duplicateCharacter = async (index) =>'),
        cardOps.indexOf('const toggleBatchDeleteMode'),
    );
    assert.ok(duplicate.includes('copy.uuid = generateUUID();'), 'a copy is a new card');
    assert.ok(duplicate.includes('if (copyCardViewPrefs) await copyCardViewPrefs(char.uuid, copy.uuid);'));
    assert.ok(
        duplicate.indexOf('copyCardViewPrefs(char.uuid, copy.uuid)') < duplicate.indexOf('await selectCharacter('),
        'the copy is written before the switch reads it',
    );
    assert.ok(app.includes('preloadCardViewPrefs: statusDock.preloadCardViewPrefs,'));
    assert.ok(app.includes('copyCardViewPrefs: statusDock.copyCardViewPrefs,'));
});

// --- T8: the sheet component ------------------------------------------------

test('T8: the sheet is a single-root component that drives itself through the dock', () => {
    assert.equal((sheet.match(/<section\b/g) || []).length, 1, 'one root element');
    assert.ok(sheet.includes('<section v-show="statusDockMounted" ref="root" class="status-dock" :data-sheet="statusDockSheet"'));
    // The composable sizes the sheet from the outside, so the element has to be
    // handed to it (2026-12-13 browser run: the first build never did, and the
    // sheet stayed 0px tall while the log was pushed for nothing).
    assert.ok(sheet.includes('onMounted(() => { if (dock.registerStatusDockSheet) dock.registerStatusDockSheet(root.value); });'));
    assert.ok(sheet.includes('onBeforeUnmount(() => { if (dock.registerStatusDockSheet) dock.registerStatusDockSheet(null); });'));
    // The element can be swapped under the component: after a render error Vue
    // mounts a new root for the same instance, onMounted does not run again,
    // and the sheet silently stays closed (2026-12-13).
    assert.ok(sheet.includes('watch(root, (el) => { if (el && dock.registerStatusDockSheet) dock.registerStatusDockSheet(el); });'));
    // The empty branch catches every floor without a card before anything
    // reads active.kind: that render error is what the line above is for. It is
    // never skipped — and since 2026-12-16 it shows nothing: such a floor is the
    // bar alone and the title row says it (T16).
    const emptyBranch = sheet.indexOf('v-else-if="!active"');
    assert.ok(emptyBranch > 0 && emptyBranch < sheet.indexOf("active.kind === 'panel'"), 'a floor without a card is decided before active.kind is read');
    assert.ok(sheet.includes('<template v-else-if="!active"></template>'), 'the branch is empty');
    assert.ok(sheet.includes('components: { UiTemplateFrame },'), 'panels reuse the log\'s frame component');
    assert.ok(sheet.includes('const ctx = inject("appContext");'));
    assert.ok(sheet.includes('dock.buildStatusDockCardFrame(card)'), 'documents mount as a real frame element');
    assert.equal((sheet.match(/@pointerdown="statusDockPointerDown"/g) || []).length, 2, 'handle and title row take the gesture');
    // panels and documents take the same routes the log takes
    assert.ok(sheet.includes('<ui-template-frame :html="active.html"></ui-template-frame>'));
    assert.ok(dockComposable.includes("card?.kind === 'html' ? createExecutableHtmlIframe(card.html, 'status-dock-frame') : null"));
});

// --- T13: the composer is a fixed bottom bar (2026-12-13) --------------------

test('T13: the composer is a full-width bottom bar and the sheet sits on its top edge', () => {
    // Review finding: the sheet was anchored to the top edge of the composer's
    // transparent container, and that container's padding showed between the
    // sheet and the visible island as a band that messages scrolled through.
    // The composer is the bar itself now, so its box is its surface and there
    // is nothing in between. One composer for the whole app: the dock is a
    // per-card switch, a composer that changed shape with it would only jar.
    assert.ok(messageInput.includes('class="absolute bottom-0 left-0 right-0 w-full z-30 flex justify-center flex-shrink-0 transition-all duration-300 input-area-mobile input-island">'));
    // no padding utilities on the bar (the padding is the rule below), no
    // pass-through (the surface takes the taps itself), and no material: a bar
    // is chrome, messages must not show through it as they did through the island
    assert.equal(/input-area-mobile[^"]*(p-2 |pointer-events-none|rph-glass)/.test(messageInput), false);
    assert.equal((messageInput.match(/rph-glass/g) || []).length, 0, 'the composer is not a material surface any more');
    // the column inside carries no card chrome and no material
    assert.ok(messageInput.includes('class="relative w-full max-w-lg pointer-events-auto flex flex-col input-column">'));
    assert.equal((messageInput.match(/rounded-3xl/g) || []).length, 0, 'the island card is gone');
    // flush with the bottom edge (the safe area rides on the padding), a hairline
    // on top, the dock sheet's own opaque fill
    // 2026-12-14, a device finding: 0.375rem under the tool strip read as the
    // safe area gone on a 3-button-nav phone (safe inset 0) — the floating
    // island had left ~18px there. 0.875rem puts the breathing room back and
    // the env() still grows it under a gesture bar.
    assert.match(styles, /\.input-area-mobile\s*\{\s*padding: 0\.5rem 0\.75rem max\(0\.875rem, env\(safe-area-inset-bottom, 0px\)\);\s*border-top: 1px solid rgb\(var\(--border-gray-200\)\);\s*background-color: rgb\(var\(--bg-surface\)\);\s*\}/);
    // lifted by the keyboard inset whatever its surface (the material tier included)
    assert.match(styles, /\.input-area-mobile\s*\{\s*bottom: var\(--keyboard-inset, 0px\) !important;\s*\}/);
    // solid tier: a plain fill, no card chrome left to compensate for
    assert.match(styles, /\.input-area-mobile:not\(\.rph-glass\)\s*\{\s*background-color: rgb\(var\(--bg-surface\)\) !important;\s*\}/);
    assert.match(styles, /\.input-island:not\(\.rph-glass\)\s*\{\s*background-color: rgb\(var\(--bg-surface\)\) !important;\s*border-radius: 0 !important;\s*box-shadow: none !important;\s*\}/);
    assert.match(styles, /\[data-theme='dark'\] \.input-island:not\(\.rph-glass\)\s*\{\s*background-color: rgb\(var\(--bg-surface\)\) !important;\s*\}/);
    assert.doesNotMatch(styles, /\[data-theme='dark'\] \.input-island\s*\{[^}]*box-shadow/, 'a bar has no drop shadow');
    // the sheet is full width and is told the bar's top edge, which is the bar's visible top
    assert.match(styles, /\.status-dock\s*\{[^}]*left: 0;\s*right: 0;/);
    assert.ok(dockComposable.includes("islandEl = paneEl.querySelector('.input-area-mobile');"));
});

// --- T8b: the pointer on the handle strip ------------------------------------

test('T8b: the "new card" pointer is a 44px target that never takes the tabs', () => {
    // The jump button spans the handle strip, which grows to 44px while it is
    // shown; expanding a 22px chip with hit-expand would be clipped by the
    // sheet's overflow, and growing it downwards would take the tabs' targets.
    assert.ok(sheet.includes(`:class="{ 'status-dock--pointer': statusDockUnreadFloor !== null }"`));
    assert.ok(sheet.includes('<button v-if="statusDockUnreadFloor !== null" type="button" class="status-dock__flag"'));
    assert.ok(sheet.includes('<span class="status-dock__flag-pill bg-primary-600 text-white">第 {{ unreadLabel }} 层有新卡</span>'));
    assert.match(styles, /\.status-dock__flag\s*\{[^}]*height: 2\.75rem;/);
    assert.match(styles, /\.status-dock--pointer \.status-dock__grab\s*\{[^}]*height: 2\.75rem;/);
    // "updated" is a status line, not a control: it floats over the handle and
    // must not take the handle's tap
    assert.ok(sheet.includes('<div v-else-if="statusDockFlashUpdated" class="status-dock__flag status-dock__flag--status" role="status">'));
    assert.match(styles, /\.status-dock__flag--status\s*\{\s*pointer-events: none;/);
});

// --- T12: the geometry model (2026-12-13 browser findings) -------------------

test('T12: the sheet pushes the log through a spacer and never past the log\'s own floor', () => {
    // Not the log's margin: the log carries transition-all and its margin
    // trailed the sheet by half a second, covering text mid-move.
    assert.ok(dockComposable.includes("spacerEl.className = 'status-dock__spacer';"));
    assert.ok(dockComposable.includes('paneEl.insertBefore(spacerEl, sheetEl);'));
    assert.ok(dockComposable.includes('if (spacerEl) spacerEl.style.height = css;'));
    assert.equal(/marginBottom/.test(dockComposable), false, "the log's own style is never written");
    assert.match(styles, /\.status-dock__spacer\s*\{\s*flex: none;\s*height: 0;\s*\}/);
    // The log cannot shrink below its own padding; a sheet taller than that
    // only covers it. Both numbers come from the layout, never from constants.
    assert.ok(dockComposable.includes('logFloor = (parseFloat(style.paddingTop) || 0) + (parseFloat(style.paddingBottom) || 0);'));
    assert.ok(dockComposable.includes('const heights = statusDockSnapHeights(stageHeight(), STATUS_DOCK_TUNING, maxSheetHeight(), contentHeight);'));
    assert.ok(dockComposable.includes('const ceiling = Math.min(stageHeight(), maxSheetHeight(), snapHeightFor(\'full\'));'));
    assert.ok(dockComposable.includes('maxHeight: maxSheetHeight(),'));
    // A finger that came to rest before letting go is not a fling.
    assert.ok(dockComposable.includes('if (performance.now() - last.t < 70) {'));
    // Opening from closed keeps a reader on the newest line there too.
    assert.equal(/previous !== 'closed' && isAtLogEnd/.test(dockComposable), false, 'the first open keeps the newest line');
    assert.ok(dockComposable.includes(': !!log && isAtLogEnd(logEndState(log));'));
    // The reading line and the jump work in content coordinates and the jump
    // lands under the floating chat header.
    assert.ok(dockComposable.includes('const base = log.getBoundingClientRect().top - log.scrollTop;'));
    assert.ok(dockComposable.includes("const clearance = (parseFloat(getComputedStyle(log).paddingTop) || 0) + 12;"));
    // A floor outside the log's render window is reached through the log's own
    // window loaders, one batch per pass and bounded.
    assert.ok(dockComposable.includes('const bringFloorIntoWindow = async (index) => {'));
    assert.ok(dockComposable.includes('const loader = upward ? loadEarlierChatMessages : index > Math.max(...rendered) ? loadLaterChatMessages : null;'));
    // coming down, the viewport waits at the end of the log: parked at the top of
    // the window it made the log's own scroll handler move the window back up
    assert.ok(dockComposable.includes('if (!upward) log.scrollTop = log.scrollHeight;'));
    assert.ok(dockLogic.includes('jumpMaxPasses: 60,'));
    assert.equal(/setTimeout\(\(\) => jumpStatusDockToFloor/.test(dockComposable), false, 'no blind scroll-and-retry');
    // The composer island moves with a transition when the keyboard opens.
    assert.ok(dockComposable.includes('nextTick(() => trackAnchors());'));
});

test('T12c: with the dock up, a reader on the newest line rides along as a reply comes in', () => {
    // 2026-12-13, a real send through a local API with the dock off: the log has
    // no follow of its own, so the reply grew on below the composer. The dock's
    // choreography plays on the floor being read, hence this is part of the dock.
    // It is the rows' size that is watched, not the message: a finished reply is
    // laid out again (its card becomes a frame, its variable panels attach) with
    // no change to the message, and that late growth is what dropped the reader
    // in one run out of two when the follow keyed on the message instead.
    assert.ok(dockComposable.includes('growthObserver = new ResizeObserver((entries) => {'));
    assert.ok(dockComposable.includes('if (!log) return;\n            // A block that goes away'));
    assert.ok(dockComposable.includes('if (entries.some((entry) => grownAtTheEnd(entry.target, log))) log.scrollTop = log.scrollHeight;'));
    // only growth at the end of the content counts: a floor that changes above
    // the reader moves the end away from them, it puts nothing under their last line
    assert.ok(dockComposable.includes("for (const child of log.children) if (child.dataset.chatIndex != null) lastRow = child;"));
    assert.ok(dockComposable.includes('return target.getBoundingClientRect().bottom >= lastRow.getBoundingClientRect().bottom - 1;'));
    // the reader's place: on the newest line whenever a scroll ends there, and
    // lost only by scrolling up. The carry along above fires a scroll event too,
    // and the log may have grown again by the time it does: a place taken from
    // the geometry there called a carried reader lost (a reply streaming in
    // dropped the reader on its first lines, 2026-12-13).
    assert.ok(dockComposable.includes('if (!clamped && top < lastScrollTop - 2 && state.scrollHeight - state.clientHeight - top > 1) {'));
    assert.ok(dockComposable.includes('if (logTouched) leaving = true; else onNewestLine = false;'));
    assert.ok(dockComposable.includes('} else if (!leaving && isAtLogEnd(state)) {\n            onNewestLine = true;'));
    assert.equal(/onNewestLine = !log \|\| isAtLogEnd/.test(dockComposable), false, 'never re-read from the geometry alone');
    // ...nor may a clamp read as a move up. A block that goes away (the
    // "generating" mark before the first piece of a reply) shrinks the log under
    // the reader and the browser clamps them onto the new end; by the time that
    // scroll event arrives the reply may have grown the log again. The end is
    // noted while the shrink is the only change (2026-12-13: one run out of two
    // dropped the reader on the first line of a reply).
    assert.ok(dockComposable.includes('const end = log.scrollHeight - log.clientHeight;\n            if (end < lastScrollTop - 1) clampTop = end;'));
    assert.ok(dockComposable.includes('const clamped = clampTop !== null && Math.abs(top - clampTop) <= 1;\n        clampTop = null;'));
    // A finger may still come back down, so it decides when it lifts (a tiny
    // jiggle keeps the newest line); a wheel or a trackpad means it at once.
    assert.ok(dockComposable.includes("log?.addEventListener?.('touchstart', onLogTouchStart, { passive: true });"));
    assert.ok(dockComposable.includes("log?.addEventListener?.('touchend', onLogTouchEnd, { passive: true });"));
    assert.ok(dockComposable.includes("log?.addEventListener?.('touchcancel', onLogTouchEnd, { passive: true });"));
    assert.ok(dockComposable.includes('onNewestLine = !!log && isAtLogEnd(logEndState(log));'));
    // going for another floor leaves the newest line before the window loads its batches
    assert.ok(dockComposable.includes('if (index < history().length - 1) { onNewestLine = false; leaving = false; }'));
    // never keyed on the message: content and length say nothing about the layout
    assert.equal(/content \?\? ''\)\.length/.test(dockComposable), false, 'no text-length watcher');
    assert.equal(/followLogGrowth/.test(dockComposable), false);
    // the rows are direct children of the log and come and go with its render window
    assert.ok(dockComposable.includes('for (const row of log.children) growthObserver.observe(row);'));
    // the log itself too: a sheet moving between stops, a keyboard or a rotation
    // change how much of it shows without touching a row (2026-12-13: the sheet's
    // return from the bar to half pushed a reader off the newest line in one run
    // out of five)
    assert.ok(dockComposable.includes('growthObserver.disconnect();\n        growthObserver.observe(log);\n        for (const row of log.children) growthObserver.observe(row);'));
    assert.ok(dockComposable.includes('onNewestLine = true;\n        lastScrollTop = NaN;\n        clampTop = null;\n        nextTick(watchLogRows);'));
    const lengthWatcher = dockComposable.slice(dockComposable.indexOf('watch(() => history().length, () => {'));
    assert.ok(lengthWatcher.includes('nextTick(watchLogRows);'), 'a new row is watched');
    assert.ok(dockComposable.includes('clearTimeout(followTimer);\n        followTimer = 0;\n        followSince = 0;\n        onNewestLine = true;'), 'a new conversation starts on its newest line');
    // A log that keeps moving (a reply streaming in carries the reader along
    // with every piece) is still read: the trailing wait is capped.
    assert.ok(dockComposable.includes('const wait = Math.min(delay, delay * STATUS_DOCK_TUNING.followMaxWaits - (now - followSince));'));
    assert.ok(dockComposable.includes('followTimer = setTimeout(applyFollow, Math.max(0, wait));'));
    assert.ok(dockLogic.includes('followMaxWaits: 3,'));
    assert.ok(dockComposable.includes('followTimer = 0;\n        followSince = 0;\n        if (!statusDockEnabled.value || !statusDockOpen.value || drag) return;'), 'every read starts a new row of moves');
});

test('T12b: entering a card that has the dock on raises its bar once the log has cards', () => {
    // Deviation from plan §6.7 (2026-12-13): with the dock on the cards are no
    // longer in the log, so a bar that stays closed on entry would leave them
    // nowhere at all.
    assert.ok(dockComposable.includes('const armEntry = () => {'));
    assert.equal((dockComposable.match(/armEntry\(\);/g) || []).length, 3, 'card switch (both preference paths) and branch switch');
    assert.ok(dockComposable.includes('if (!statusDockOpen.value) setStatusDockSheet(\'peek\', { silent: true, auto: true });'));
    assert.ok(dockComposable.includes('openDefaultStop();'), 'the log change and the first card both retry it');
    // only the dock's own moves leave the raise armed
    assert.ok(dockComposable.includes('if (!options.auto) entryPending = false;'));
    assert.equal((dockComposable.match(/auto: true/g) || []).length, 5, 'entry raise, keyboard yield and restore, generation retreat and return');
});

// --- T14: fitted stops (2026-12-13, the maintainer's call) -------------------

test('T14: the open sheet is only as tall as the card on show, up to its stop', () => {
    // What is measured: the title rows plus the card, from the layout — but
    // only a card with a real height. With no card the stop decides; a frame
    // reports its height only after it has loaded and its first report can be
    // an empty one (2026-12-13, seen in the browser: 4px, then the real height),
    // so until then the sheet keeps the height it has.
    assert.ok(dockComposable.includes("card = body ? body.querySelector('.status-dock__card') : null;"));
    assert.ok(dockComposable.includes("const frame = card ? card.querySelector('iframe') : null;"));
    assert.ok(dockComposable.includes("const reported = !frame || (!!frame.style.height && frame.style.height !== 'auto');"));
    assert.ok(dockComposable.includes('const measured = !!card && reported && card.offsetHeight >= STATUS_DOCK_TUNING.minFittedCardHeight;'));
    assert.ok(dockComposable.includes('if (grab && bar && body && measured) {'));
    assert.ok(dockComposable.includes('if (card === null) contentHeight = 0;'));
    assert.ok(dockComposable.includes("sheetFitsHalf.value = height > 0") === false, 'nothing fits to an unmeasured height');
    assert.ok(dockLogic.includes('minFittedCardHeight: 24,'));
    assert.ok(dockComposable.includes('+ grab.offsetHeight + bar.offsetHeight'));
    assert.ok(dockComposable.includes('+ (parseFloat(bodyStyle.paddingTop) || 0) + (parseFloat(bodyStyle.paddingBottom) || 0)'));
    assert.ok(dockComposable.includes('+ card.offsetHeight;'));
    // What re-fits: the title rows, the card itself (a frame reports its height
    // late, a panel grows with its variables) and a card area that changed its
    // children (floor, tab, skeleton).
    assert.ok(dockComposable.includes('contentObserver = new ResizeObserver(scheduleRefit);'));
    assert.ok(dockComposable.includes("for (const row of sheetEl.querySelectorAll('.status-dock__grab, .status-dock__bar')) contentObserver.observe(row);"));
    assert.ok(dockComposable.includes("contentMutation = new MutationObserver(scheduleRefit);"));
    assert.ok(dockComposable.includes("contentMutation.observe(sheetEl.querySelector('.status-dock__body'), { childList: true });"));
    assert.ok(dockComposable.includes('if (watchedCard && contentObserver) contentObserver.unobserve(watchedCard);'));
    assert.ok(dockComposable.includes('if (card && contentObserver) contentObserver.observe(card);'));
    // The re-fit moves the sheet at its current stop with the same animation a
    // stop change uses, and leaves a sheet under a finger alone.
    assert.ok(dockComposable.includes('const scheduleRefit = () => {'));
    assert.ok(dockComposable.includes('measureSheetContent();\n            if (!statusDockOpen.value || drag) return;'));
    assert.ok(dockComposable.includes('const target = snapHeightFor(sheet.value);'));
    assert.ok(dockComposable.includes('animateSheetTo(target, { keep, hold: !keep });'));
    assert.ok(dockComposable.includes('const animateSheetTo = (to, { keep = false, hold = false, done } = {}) => {'));
    assert.equal((dockComposable.match(/const tick = \(now\) => \{/g) || []).length, 1, 'one sheet animation loop, shared');
    // A drag cannot pull the sheet past its card; the release settles on the
    // fitted stops; the chevron folds a sheet that has no taller stop.
    assert.ok(dockComposable.includes("sheetFitsHalf.value = contentHeight > 0 && snapHeightFor('half') >= snapHeightFor('full') - 0.5;"));
    assert.ok(dockComposable.includes('            contentHeight: statusDockBarOnly.value ? 1 : contentHeight,\n        }));'));
    assert.ok(dockComposable.includes('statusDockOpen.value ? sheet.value : lastSnap.value,\n            sheetFitsHalf.value,\n        ));'));
    assert.ok(dockComposable.includes("const statusDockStepLabel = computed(() => {"));
    assert.ok(dockComposable.includes("return sheet.value === 'full' && !sheetFitsHalf.value ? '收到半屏' : '收到坞条';"));
    // The sheet's chevron reads both; nothing in it keys off the stop alone.
    assert.ok(sheet.includes(':title="statusDockStepLabel" :aria-label="statusDockStepLabel"'));
    assert.ok(sheet.includes(":d=\"statusDockSheetFolds ? 'M6 10l6 6 6-6' : 'M6 14l6-6 6 6'\""));
    assert.equal(sheet.includes("statusDockSheet === 'full' ?"), false, 'the chevron no longer decides from the stop alone');
    assert.ok(dockLogic.includes('export function statusDockSnapHeights(stageHeight, tuning, maxHeight = Infinity, contentHeight = 0) {'));
    assert.ok(dockLogic.includes('export function stepStatusDockSnap(snap, fitsHalf = false) {'));
});

// --- T9: runtime smoke of the composable ------------------------------------

test('T9: the dock runs end to end on plain refs without a DOM (runtime smoke)', async () => {
    const { ref } = await import('vue');
    const { useStatusDock } = await import('../src/composables/useStatusDock.mjs');
    const stored = new Map();
    const writes = [];
    const receiving = ref(false);
    const blocks = { top: ['<p>panel</p>'], topNames: ['状态栏'], bottom: [], bottomNames: [], updatedAt: 5 };
    const chatHistory = ref([{ role: 'assistant', id: 'a1', content: 'Hello', uiTemplateBlocks: blocks }]);
    const currentCharacter = ref({ uuid: 'u1', name: 'One' });
    const dock = useStatusDock({
        chatHistory,
        currentCharacter,
        activeStoryBranchId: ref('main'),
        chatContainer: ref(null),
        isGenerating: ref(false),
        isRemoteGenerating: ref(false),
        isReceiving: receiving,
        isMessageThinkingOrRunning: () => false,
        uiTemplateUpdateStatus: ref({ state: 'idle', targetMessageId: null }),
        activeUiTemplates: ref([]),
        isMobileKeyboardOpen: ref(false),
        isExternalInputFocused: ref(false),
        renderMarkdownDocked: (text) => ({ html: `<p>${text}</p>`, cards: [], blank: false }),
        messageUsesHtmlFrame: () => false,
        messageHasUiTemplateBlocks: (msg) => !!(msg.uiTemplateBlocks && (msg.uiTemplateBlocks.top || []).length),
        getMainText: (msg) => msg.content,
        createExecutableHtmlIframe: (html) => ({ html }),
        getScopedStoredValue: async (name, id) => {
            assert.equal(name, 'view_prefs');
            return stored.get(id) || null;
        },
        setScopedStoredValue: async (name, id, value) => {
            writes.push([name, id, value]);
            stored.set(id, value);
        },
    });
    const settled = () => new Promise(resolve => setTimeout(resolve, 0));

    assert.equal(dock.statusDockEnabled.value, false, 'off by default');
    assert.equal(dock.statusDockCandidate(chatHistory.value[0]), true, 'a reply with panels is a candidate');
    assert.equal(dock.statusDockCandidate({ role: 'user', content: 'hi' }), false);

    // switching on persists under the card-level key and opens the bar (D4)
    dock.toggleStatusDock();
    assert.equal(dock.statusDockEnabled.value, true);
    assert.deepEqual(writes[0].slice(0, 2), ['view_prefs', 'u1']);
    assert.equal(writes[0][2].statusDock, true);
    assert.equal(dock.statusDockSheet.value, 'peek');
    assert.equal(dock.statusDockSettingVisible.value, true);

    // the view is derived from the floor on show
    dock.statusDockCurrentFloor.value = 0;
    assert.equal(dock.statusDockView.value.cards.length, 1);
    assert.equal(dock.statusDockView.value.cards[0].label, '状态栏');
    assert.equal(dock.statusDockActiveCard.value.kind, 'panel');

    // a plain stream carries no flag on the message: while the reply is being
    // received its floor is pending, and shows its cards once it has landed
    chatHistory.value = [...chatHistory.value, { role: 'assistant', id: 'a2', content: 'text with no card yet' }];
    dock.statusDockCurrentFloor.value = 1;
    assert.equal(dock.statusDockView.value.pending, null, 'a finished reply is not pending');
    receiving.value = true;
    assert.equal(dock.statusDockView.value.pending, 'streaming', 'the floor being received shows the skeleton');
    assert.deepEqual(dock.statusDockView.value.cards, []);
    dock.statusDockCurrentFloor.value = 0;
    assert.equal(dock.statusDockView.value.pending, null, 'an older floor keeps its cards while a reply streams');
    dock.statusDockCurrentFloor.value = 1;
    receiving.value = false;
    assert.equal(dock.statusDockView.value.pending, null);
    chatHistory.value = chatHistory.value.slice(0, 1);
    dock.statusDockCurrentFloor.value = 0;

    // a copy inherits the switch (D3); a card without it copies nothing
    await dock.copyCardViewPrefs('u1', 'u2');
    assert.deepEqual(writes[1].slice(0, 2), ['view_prefs', 'u2']);
    dock.toggleStatusDock();
    assert.equal(writes[2][2].statusDock, false);
    await dock.copyCardViewPrefs('u1', 'u4');
    assert.equal(writes.length, 3, 'no write when the source has the dock off');

    // switching cards resets the session and applies the new card's preference;
    // a card that has the dock on gets its bar back once the preference is in
    currentCharacter.value = { uuid: 'u2', name: 'Copy' };
    assert.equal(dock.statusDockSheet.value, 'closed', 'the sheet closes with the old conversation');
    assert.equal(dock.statusDockCurrentFloor.value, null);
    await settled();
    assert.equal(dock.statusDockEnabled.value, true, 'the copy has the dock on');
    assert.equal(dock.statusDockSheet.value, 'peek', 'and its bar is up for a log that has cards');

    // a preloaded preference applies synchronously with the switch
    await dock.preloadCardViewPrefs({ uuid: 'u3' });
    currentCharacter.value = { uuid: 'u3', name: 'Three' };
    assert.equal(dock.statusDockEnabled.value, false, 'a card that never set it is off');
    assert.equal(dock.statusDockSheet.value, 'closed');
    await settled();
    assert.equal(dock.statusDockSheet.value, 'closed', 'and nothing is raised for it');

    // the raise waits for the log: a card with the dock on and no card floor
    // yet raises the bar when the first one arrives
    stored.set('u5', { statusDock: true });
    await dock.preloadCardViewPrefs({ uuid: 'u5' });
    chatHistory.value = [{ role: 'user', content: 'hi' }];
    currentCharacter.value = { uuid: 'u5', name: 'Five' };
    await settled();
    assert.equal(dock.statusDockEnabled.value, true);
    assert.equal(dock.statusDockSheet.value, 'closed', 'nothing to hold yet');
    chatHistory.value = [...chatHistory.value, { role: 'assistant', id: 'a9', content: 'Hello', uiTemplateBlocks: blocks }];
    await settled();
    assert.equal(dock.statusDockSheet.value, 'peek', 'the first card raises the bar');

    // a card without a uuid (one the switch flow never met) works for the
    // session but cannot persist anything
    chatHistory.value = [];
    currentCharacter.value = { name: 'Legacy' };
    assert.equal(dock.statusDockEnabled.value, false);
    dock.toggleStatusDock();
    assert.equal(dock.statusDockEnabled.value, true);
    assert.equal(writes.length, 3, 'nothing persisted without a uuid');
});

// --- T10: red lines and touch surfaces --------------------------------------

test('T10: the runtime red lines are untouched and the dock keeps its tuning in one place', () => {
    assert.ok(policy.includes('activeIframes: 3'), 'active frames stay capped at 3');
    assert.ok(policy.includes('frameMaxHeight: 4000'));
    assert.ok(policy.includes('renderCache: 100'));
    assert.ok(dockLogic.includes('export const STATUS_DOCK_TUNING = Object.freeze({'));
    for (const member of ['peekHeight', 'halfRatio', 'flingVelocity', 'readLineRatio', 'endSlack', 'anchorSlack', 'followDelay', 'followMaxWaits', 'minFittedCardHeight', 'jumpHold']) {
        assert.ok(dockLogic.includes(`${member}:`), `tuning member ${member}`);
    }
});

test('T11: the sheet follows the touch-surface rules', () => {
    // the drag surfaces own the gesture
    assert.match(styles, /\.status-dock__grab\s*\{[^}]*touch-action: none;/);
    assert.match(styles, /\.status-dock__bar\s*\{[^}]*touch-action: none;/);
    // every control under 44px visual carries the hit expansion
    assert.ok(sheet.includes('class="status-dock__floor hit-expand [--hit-out:-4px]"'));
    assert.equal((sheet.match(/class="status-dock__icon hit-expand \[--hit-out:-2px\]"/g) || []).length, 3, 'pin, step, close');
    assert.ok(sheet.includes('class="status-dock__tab hit-expand [--hit-out:-4px]"'));
    // From three cards on the title row belongs to the tabs: the chip keeps its
    // number, still 36px visual + hit-expand -4px = 44px target (2026-12-13: on
    // a 390px screen "第 09 层" and three tabs left every tab one character).
    // A long tab name needs that room at any count (2026-12-16, T18).
    assert.match(styles, /\.status-dock__floor--compact\s*\{\s*min-width: 2\.25rem;\s*padding: 0 0\.5rem;\s*\}/);
    assert.match(styles, /\.status-dock__floor--compact \.status-dock__floor-words\s*\{\s*display: none;\s*\}/);
    assert.ok(sheet.includes("'status-dock__floor--compact': floorCompact"));
    assert.ok(sheet.includes("const floorCompact = computed(() => cards.value.length >= 3 || cards.value.some((card) => labelUnits(card.label) > 6));"));
    // the words it loses are still what assistive tech reads
    assert.ok(sheet.includes('`第 ${floorNumber} 层，跳到这一层的正文`'));
    // it is the tabs' padding and the row's own that tighten, never the gap between tabs
    assert.match(styles, /\.status-dock__bar--many \.status-dock__tab\s*\{\s*padding: 0 0\.375rem;\s*\}/);
    assert.match(styles, /\.status-dock__bar--many\s*\{\s*padding: 0 0\.25rem;\s*\}/);
    assert.ok(sheet.includes("'status-dock__bar--many': floorCompact, 'status-dock__bar--crowded': barCrowded"));
    assert.ok(sheet.includes('const barCrowded = computed(() => cards.value.length >= 3);'), 'only three tabs on cap every tab at half the row');
    assert.match(styles, /\.status-dock__tabs\s*\{[^}]*gap: 0\.5rem;/);
    // no bare hover on the dock's own rules (touch-surface-contract T1 is the gate; this is the local mirror)
    const section = styles.slice(styles.indexOf('/* ===== Status dock (2026-12-13) ====='));
    assert.ok(section.length > 0, 'the dock styles section exists');
    assert.ok(!/:hover(?![\w-])/.test(section));
});

// --- T15: what the log may call "card only" --------------------------------

test('T15: only a floor that really lost a card to the dock reads as card-only; prose and error replies always show', () => {
    // 2026-12-15, the maintainer's card (39 display regexes, every paragraph
    // wrapped in block markup): with the dock on, all of its prose vanished
    // from the log behind the card-only line, and so did an error reply — a
    // card interaction "got no reply" where the reply was the missing API key
    // error. Two causes, both pinned here. The demo card carries no display
    // regex, which is why no earlier check met it.
    // 1. The renderer path for "starts with block HTML" returned the inline
    //    string to the docked caller too. It now returns the docked object:
    //    the markup is the body, and no card left the text.
    const blockPath = renderer.slice(renderer.indexOf('const startsWithBlockHtml = matchesHtmlBlockStart(trimmed);'), renderer.indexOf("if (lowerTrimmed.includes('<html')"));
    assert.ok(blockPath.length > 0, 'the block-HTML path is locatable');
    assert.match(blockPath, /if \(sink\) return finishDocked\(cacheKey, result, false, cacheable\);\s*return finalize\(cacheKey, result, cacheable\);/);
    // every way out of the renderer that returns the inline string has its
    // docked twin right before it
    const inlineReturns = [...renderer.matchAll(/return finalize\(cacheKey, [^,]+, cacheable\);/g)];
    assert.ok(inlineReturns.length >= 4, 'the inline returns are found');
    for (const match of inlineReturns) {
        const before = renderer.slice(Math.max(0, match.index - 220), match.index);
        assert.ok(/if \(sink\) return finishDocked\(/.test(before), `an inline return without its docked twin: "${match[0]}"`);
    }
    // 2. The log: a string from a path without a twin is the body; an error
    //    reply is never docked; the card-only line needs a card on the floor.
    assert.ok(messageList.includes("if (typeof result === 'string') return result;"), 'a string result is the body, never "no body"');
    assert.ok(messageList.includes("if (msg.isError) return ctx.renderMarkdown(text, msg.role, false, !streaming) || '';"), 'an error reply renders as with the dock off');
    // only an assistant reply is ever docked: the dock lists nothing else, so a
    // docked user message would leave the log for nowhere
    assert.ok(messageList.includes("if (msg.role !== 'assistant') return ctx.renderMarkdown(text, msg.role, false, !streaming) || '';"), 'a non-assistant message is never docked');
    assert.ok(messageList.includes("if (!msg || msg.role !== 'assistant' || msg.isError) return false;"), 'and never reads as card-only');
    assert.ok(messageList.includes('const statusDockFloorHasCards = (msg) => {'));
    assert.ok(messageList.includes('<div v-else-if="statusDockFloorHasCards(msg)" class="markdown-body">'), 'the card-only line is conditional on a card');
    assert.equal(messageList.includes('<div v-else class="markdown-body">'), false, 'the card-only line is never the bare fallback');
    assert.ok(messageList.includes('statusDockMainHtml, statusDockMainHasBody, statusDockFloorHasCards };'), 'the template can reach the helper');
    // the dock itself already keeps error replies out of its card list
    assert.match(dockComposable, /msg\.role !== 'assistant' \|\| msg\.isTriggered \|\| msg\.isError\) return EMPTY_VIEW;/);
});

// --- T16: a floor without a card is the bar alone ----------------------------

test('T16: a floor with nothing to show is the bar alone: every open stop is the bar height, and the chevron has nothing to open', () => {
    // 2026-12-16, the maintainer's card: a card interaction was answered by the
    // missing-key error, and the sheet stood over half the chat with the one
    // line "no card here" while the error sat above it.
    assert.ok(dockComposable.includes('const statusDockBarOnly = computed(() => statusDockView.value.pending === null && statusDockView.value.cards.length === 0);'), 'nothing to show: no card, nothing pending');
    assert.ok(dockComposable.includes("return statusDockBarOnly.value && snap !== 'closed' ? heights.peek : heights[snap];"), 'every open stop is the bar stop');
    assert.ok(dockComposable.includes('watch(statusDockBarOnly, () => { if (sheetEl) scheduleRefit(); });'), 'a reply that ends without a card turns the sheet into the bar');
    assert.ok(dockComposable.includes("if (statusDockBarOnly.value) return '这一层没有状态栏';"), 'the chevron says why');
    assert.match(dockComposable, /const stepStatusDockSheet = \(\) => \{\s+\/\/ Nothing to open on a floor without a card\.\s+if \(statusDockBarOnly\.value\) return;/, 'and does nothing');
    assert.ok(dockComposable.includes('contentHeight: statusDockBarOnly.value ? 1 : contentHeight,'), 'a release settles on the bar');
    // the title row keeps the line; the card area shows nothing
    assert.ok(sheet.includes('<span v-if="!pending && !cards.length" class="status-dock__tab status-dock__tab--single">{{ emptyLabel }}</span>'));
    assert.ok(sheet.includes(':disabled="statusDockBarOnly"'), 'the chevron is disabled');
    assert.ok(sheet.includes('statusDockBarOnly: dock.statusDockBarOnly,'), 'the sheet can reach it');
    assert.equal(/status-dock__empty/.test(sheet), false, 'no "no card here" line in the card area');
    assert.equal(/\.status-dock__empty/.test(styles), false, 'and no rule left for it');
    assert.match(styles, /\.status-dock__icon:disabled\s*\{\s*opacity: 0\.4;\s*\}/);
    // a reply on its way is not "nothing to show": the skeleton keeps its stop
    assert.ok(sheet.includes('<div v-if="pending" class="status-dock__skeleton" role="status">'));
});

// --- T17: what is on show ----------------------------------------------------

test('T17: the card on show is the one the reader picked, else the floor\'s first — nothing carries over from the floor before', () => {
    // Tried and dropped (2026-12-16): carrying the card on show over to the
    // next floor kept a reader who never picked a tab on one kind of card,
    // floor after floor, and hid each floor's first card — the card author's
    // order. A picked tab already stays picked for every floor that has it
    // (T16b).
    assert.match(dockComposable, /const statusDockActiveCard = computed\(\(\) => \{\s+const cards = statusDockView\.value\.cards;\s+return cards\.find\(\(card\) => card\.id === activeCardId\.value\) \|\| cards\[0\] \|\| null;\s+\}\);/);
    assert.equal(/shownCardId/.test(dockComposable), false, 'no card is carried over');
});

// --- T18: room for a long tab name -------------------------------------------

test('T18: a long tab name gets the room — from the row, and from the floor chip', () => {
    // 2026-12-16: "你的世界·七大高定五页签状态终端" beside "好感度" read as
    // "你的世..." under half the row while the short tab hugged its text.
    assert.match(styles, /\.status-dock__tab\s*\{[^}]*max-width: calc\(100% - 4\.5rem\);/);
    assert.match(styles, /\.status-dock__tab:only-child\s*\{\s*max-width: 100%;\s*\}/, 'a lone tab has the whole row');
    assert.match(styles, /\.status-dock__bar--crowded \.status-dock__tab:not\(:only-child\)\s*\{\s*max-width: 50%;\s*\}/, 'three tabs on still share the row');
    // Widening the tabs alone was not enough — the chip's words had the room
    // (measured in the browser: "你的世界..." and no more). A name over six
    // units (a CJK character is one, anything else half) now gives the row to
    // the tabs the way three tabs do.
    assert.ok(sheet.includes("const labelUnits = (label) => [...String(label || '')].reduce((sum, ch) => sum + (ch.charCodeAt(0) > 0x2e7f ? 1 : 0.5), 0);"));
});

// --- T16b: the rule run on plain refs ----------------------------------------

test('T16b: run on plain refs — a floor without a card is the bar; a picked tab stays picked, otherwise the floor\'s first card is on show', async () => {
    const { ref, nextTick } = await import('vue');
    const { useStatusDock } = await import('../src/composables/useStatusDock.mjs');
    const panel = { top: [], topNames: [], bottom: ['<p>panel</p>'], bottomNames: ['面板'], updatedAt: 1 };
    const cardsOf = { 'card and panel': ['<p>card</p>'] };
    const receiving = ref(false);
    const chatHistory = ref([
        { role: 'assistant', id: 'a1', content: 'panel only', uiTemplateBlocks: panel },       // 0: the panel alone
        { role: 'user', id: 'u1', content: 'go' },                                            // 1
        { role: 'assistant', id: 'a2', content: 'card and panel', uiTemplateBlocks: panel },   // 2: a status card and the panel
        { role: 'assistant', id: 'a3', content: 'error', isError: true },                      // 3: an error reply
    ]);
    const dock = useStatusDock({
        chatHistory,
        currentCharacter: ref({ uuid: 'u1', name: 'One' }),
        activeStoryBranchId: ref('main'),
        chatContainer: ref(null),
        isGenerating: ref(false),
        isRemoteGenerating: ref(false),
        isReceiving: receiving,
        isMessageThinkingOrRunning: () => false,
        uiTemplateUpdateStatus: ref({ state: 'idle', targetMessageId: null }),
        activeUiTemplates: ref([]),
        isMobileKeyboardOpen: ref(false),
        isExternalInputFocused: ref(false),
        renderMarkdownDocked: (text) => ({ html: `<p>${text}</p>`, cards: cardsOf[text] || [], blank: false }),
        messageUsesHtmlFrame: () => false,
        messageHasUiTemplateBlocks: (msg) => !!(msg.uiTemplateBlocks && ((msg.uiTemplateBlocks.top || []).length || (msg.uiTemplateBlocks.bottom || []).length)),
        getMainText: (msg) => msg.content,
        createExecutableHtmlIframe: (html) => ({ html }),
        getScopedStoredValue: async () => null,
        setScopedStoredValue: async () => {},
    });
    // a microtask flush only: on plain refs there is no log to read a floor
    // from, and the follow timer puts the floor back to none when it fires
    const settled = () => nextTick();
    dock.toggleStatusDock();

    dock.statusDockCurrentFloor.value = 0;
    await settled();
    assert.equal(dock.statusDockActiveCard.value?.id, 'b:0', 'the panel is the only card');
    assert.equal(dock.statusDockBarOnly.value, false);

    // nothing carries over: the floor's first card is on show
    dock.statusDockCurrentFloor.value = 2;
    await settled();
    assert.deepEqual(dock.statusDockView.value.cards.map((card) => card.id), ['html:0', 'b:0']);
    assert.equal(dock.statusDockActiveCard.value?.id, 'html:0', 'the first card, not the panel the floor before showed');

    // a picked tab stays picked on every floor that has it
    dock.selectStatusDockCard('b:0');
    await settled();
    assert.equal(dock.statusDockActiveCard.value?.id, 'b:0');
    dock.statusDockCurrentFloor.value = 0;
    await settled();
    assert.equal(dock.statusDockActiveCard.value?.id, 'b:0');
    dock.statusDockCurrentFloor.value = 2;
    await settled();
    assert.equal(dock.statusDockActiveCard.value?.id, 'b:0', 'and back');

    // an error reply has nothing to show
    dock.statusDockCurrentFloor.value = 3;
    await settled();
    assert.equal(dock.statusDockView.value.cards.length, 0);
    assert.equal(dock.statusDockBarOnly.value, true);
    assert.equal(dock.statusDockStepLabel.value, '这一层没有状态栏');
    const stop = dock.statusDockSheet.value;
    dock.stepStatusDockSheet();
    assert.equal(dock.statusDockSheet.value, stop, 'the chevron has nothing to open');

    // a reply on its way is not "nothing to show": the newest floor, while it
    // is being received
    chatHistory.value = [...chatHistory.value, { role: 'assistant', id: 'a4', content: 'card and panel', uiTemplateBlocks: panel }];
    dock.statusDockCurrentFloor.value = 4;
    receiving.value = true;
    await settled();
    assert.equal(dock.statusDockView.value.pending, 'streaming');
    assert.equal(dock.statusDockBarOnly.value, false);
    receiving.value = false;
    await settled();
    assert.equal(dock.statusDockActiveCard.value?.id, 'b:0', 'the picked tab is still the picked tab');
});
