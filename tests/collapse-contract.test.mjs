// Collapse contract (motion plan P3, 2026-12-01).
//
// Two grid collapses (settings panels, thinking card) get the tuned base
// duration + short-tail curve, and the four native <details> accordions
// become button[aria-expanded] + the settings-collapse grid so their content
// folds instead of popping.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const read = (p) => readFile(new URL(`../${p}`, import.meta.url), 'utf8');

test('settings collapse rows, opacity and content settle together on base+standard', async () => {
  const css = await read('assets/css/styles.css');
  assert.match(css, /\.settings-collapse \{[^}]*grid-template-rows var\(--motion-base\) var\(--motion-standard\),[\s\S]{0,120}opacity var\(--motion-base\) var\(--motion-standard\);/);
  assert.match(css, /\.settings-collapse__content \{[^}]*transform var\(--motion-base\) var\(--motion-standard\),[\s\S]{0,120}opacity var\(--motion-base\) var\(--motion-standard\);/);
});

test('the thinking card collapse rides the same pair and drops the wild shorthand', async () => {
  const css = await read('assets/css/styles.css');
  // 2026-12-05 batch B3: rows AND opacity share the pair, mirroring
  // .settings-collapse — the collapse previously faded in the settings
  // panels but the thinking card only slid.
  assert.match(css, /\.cot-body \{[^}]*grid-template-rows var\(--motion-base\) var\(--motion-standard\),[\s\S]{0,120}opacity var\(--motion-base\) var\(--motion-standard\);/);
  // The cot-ui/cot-header `transition: all` shorthands narrow to real
  // properties on token curves (new-code red line: no transition-all).
  assert.match(css, /\.cot-ui \{[^}]*transition:\s*\n?\s*background-color var\(--motion-fast\) ease,/);
  assert.match(css, /\.cot-header \{[^}]*transition: background-color var\(--motion-fast\) ease, color var\(--motion-fast\) ease;/);
});

test('the four <details> accordions are button[aria-expanded] + settings-collapse now', async () => {
  // `<details>` inside explanatory comments is fine — only a real tag
  // (`<details` followed by whitespace) counts as a leftover.
  const noLeftover = (src) => !/<details[\s]/.test(src.replace(/<!--[\s\S]*?-->/g, ''));

  const list = await read('src/components/chat/MessageList.vue');
  assert.ok(noLeftover(list), 'MessageList must not keep a native <details>');
  assert.match(list, /<button type="button" class="details-trigger[^"]*"\s*\n?\s*:aria-expanded="isStepDetailOpen\(index, step\.id\)" @click="toggleStepDetail\(msg, index, step\.id\)">/);
  assert.match(list, /const openStepDetailKeys = ref\(new Set\(\)\);/);

  const modal = await read('src/components/common/ModalDialog.vue');
  assert.ok(noLeftover(modal), 'ModalDialog must not keep a native <details>');
  assert.match(modal, /:aria-expanded="wiSummaryOpen" @click="wiSummaryOpen = !wiSummaryOpen"/);
  assert.match(modal, /:aria-expanded="isContextMsgOpen\(index\)" @click="toggleContextMsg\(index\)"/);
  assert.match(modal, /const wiSummaryOpen = ref\(false\);/);
  assert.match(modal, /const isContextMsgOpen = \(index\) => openContextMsgs\.value\.has\(index\);/);

  const regex = await read('src/components/worldinfo/RegexEditorModal.vue');
  assert.ok(noLeftover(regex), 'RegexEditorModal must not keep a native <details>');
  assert.match(regex, /:aria-expanded="regexAdvancedOpen" @click="regexAdvancedOpen = !regexAdvancedOpen"/);
  assert.match(regex, /const regexAdvancedOpen = ref\(false\);/);

  const uiTemplate = await read('src/components/worldinfo/UiTemplateEditorModal.vue');
  assert.ok(noLeftover(uiTemplate), 'UiTemplateEditorModal must not keep a native <details>');
  assert.match(uiTemplate, /:aria-expanded="htmlTemplateOpen" @click="htmlTemplateOpen = !htmlTemplateOpen"/);
  assert.match(uiTemplate, /const htmlTemplateOpen = ref\(false\);/);
});

test('MessageList setup returns the timeline step handlers the template calls', async () => {
  // 52ef776 wired isStepDetailOpen/toggleStepDetail into the timeline
  // template but never added them to the setup return: the render context
  // resolved them to undefined, every conversation whose render window holds
  // a thinking/tool message threw "e.isStepDetailOpen is not a function"
  // mid-patch, and Vue dropped the whole message-list subtree - the chat
  // opened as frame-with-blank-messages on device (2026-12-03). Desktop seeds
  // carried plain-text floors (no timeline card), so only real stored
  // conversations with reasoning/tool floors hit it. Pin the return wiring.
  // 2026-12-13 (status dock): statusDockMainHtml / statusDockMainHasBody join
  // the return for the docked-text branches of the template — same failure
  // mode if they ever go missing.
  // 2026-12-15: statusDockFloorHasCards joins them — the card-only line is
  // now conditional on a card really having left the floor for the dock.
  const list = await read('src/components/chat/MessageList.vue');
  // 2026-12-22: characterAvatarUrl / characterInitial / messageAvatarUrl /
  // legacyAvatarUrl join the return for the placeholder-avatar letter circles.
  assert.match(list, /return \{ \.\.\.\(ctx \|\| \{\}\), characterAvatarUrl, characterInitial, messageAvatarUrl, legacyAvatarUrl, canSwipeGesture, onBubbleTouchStart, onBubbleTouchMove, onBubbleTouchEnd, onBubbleTouchCancel, isStepDetailOpen, toggleStepDetail, recapExpanded, recapDismissed, chatRecapText, statusDockMainHtml, statusDockMainHasBody, statusDockFloorHasCards \};/);
});

test('every converted body folds through the shared settings-collapse grid', async () => {
  for (const file of [
    'src/components/chat/MessageList.vue',
    'src/components/common/ModalDialog.vue',
    'src/components/worldinfo/RegexEditorModal.vue',
    'src/components/worldinfo/UiTemplateEditorModal.vue',
  ]) {
    const src = await read(file);
    assert.match(src, /class="details-trigger /, `${file} trigger uses the shared reset`);
    assert.match(src, /class="settings-collapse" :class="\{ 'is-open': /, `${file} body reuses the collapse grid`);
    assert.match(src, /settings-collapse__inner/, `${file} body clips through the shared inner`);
  }
});
