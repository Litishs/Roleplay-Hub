// Motion preference singleton contract (motion plan P0, 2026-12-01).
//
// prefers-reduced-motion on the JS side must go through exactly one
// matchMedia subscription (src/modules/motion-preference.mjs). These tests
// pin: the module API (prefersReducedMotion / motionDuration /
// onMotionPreferenceChange), the globalThis.RPHMotionPreference mount, the
// no-scattered-matchMedia rule, and the four JS integration points
// (swipe spring-back, Sortable easing, iframe height, card press).
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';

const read = (p) => readFile(new URL(`../${p}`, import.meta.url), 'utf8');

test('motion-preference module exposes the singleton API and global mount', async () => {
  const source = await read('src/modules/motion-preference.mjs');
  assert.match(source, /export const prefersReducedMotion/);
  assert.match(source, /export const motionDuration/);
  assert.match(source, /export const onMotionPreferenceChange/);
  assert.match(source, /globalThis\.RPHMotionPreference = RPHMotionPreference/);
  // The legacy WebView shim stays: minSdk 28 devices may only have addListener.
  assert.match(source, /addListener/);
});

test('matchMedia lives only inside the singleton (no scattered calls)', async () => {
  const app = await read('src/modules/app.mjs');
  assert.doesNotMatch(app, /matchMedia\(/);
  const pointer = await read('src/modules/pointer-list-sortable.mjs');
  assert.doesNotMatch(pointer, /matchMedia\(/, 'the pointer sort engine never queries the viewport');
  const messageList = await read('src/components/chat/MessageList.vue');
  assert.match(messageList, /import \{ prefersReducedMotion \} from "\.\.\/\.\.\/modules\/motion-preference\.mjs"/);
  const cardOps = await read('src/composables/useCardOperations.mjs');
  assert.match(cardOps, /import \{ prefersReducedMotion \} from '\.\.\/modules\/motion-preference\.mjs'/);
});

test('reduced-motion integration points are wired where the animations run', async () => {
  const app = await read('src/modules/app.mjs');
  // The sort-mode settle easing collapses to 0 under the preference; the
  // three entry-list panels pass motionDuration(180) to the pointer engine.
  for (const file of ['WorldInfoPanel.vue', 'PresetsPanel.vue', 'RegexPanel.vue']) {
    const panel = await read(`src/components/views/${file}`);
    assert.match(panel, /^import \{ motionDuration \} from "\.\.\/\.\.\/modules\/motion-preference\.mjs";$/m, `${file} imports motionDuration`);
    assert.match(panel, /animationMs: motionDuration\(180\)/, `${file} passes the reduced-motion duration`);
  }
  // The executable-card iframe height transition is dropped entirely.
  assert.match(app, /iframe\.style\.transition = prefersReducedMotion\(\) \? 'none' : 'height 0\.2s ease-out'/);
});

test('swipe spring-back and candidate fly-in respect the preference', async () => {
  const list = await read('src/components/chat/MessageList.vue');
  // setBubbleTransform lands instantly instead of gliding back.
  assert.match(list, /const setBubbleTransform[\s\S]{0,400}prefersReducedMotion\(\)[\s\S]{0,300}el\.style\.transition = '';/);
  // The out/fly-in choreography is skipped: swap in place.
  assert.match(list, /prefersReducedMotion\(\)\) \{[\s\S]{0,400}ctx\.swipeNext\(index\); else ctx\.swipePrev\(index\);/);
});

test('card press scale pulse is skipped under the preference', async () => {
  const cardOps = await read('src/composables/useCardOperations.mjs');
  assert.match(cardOps, /const beginCharacterCardPress[\s\S]{0,200}if \(prefersReducedMotion\(\)\) return;/);
});

test('module logic: singleton answers, subscribes and collapses durations', async () => {
  const source = await read('src/modules/motion-preference.mjs');
  const listeners = [];
  const changeListeners = [];
  const fakeQuery = {
    matches: false,
    addEventListener: (_type, fn) => changeListeners.push(fn)
  };
  const context = {
    window: { matchMedia: (q) => { listeners.push(q); return fakeQuery; } }
  };
  vm.createContext(context);
  // vm runs Scripts, not ESM: strip the export keywords and re-publish the
  // module scope through a global shim (same trick as startup-storage-guard).
  const runnable = source
    .replace(/export const /g, 'const ')
    .replace(/export default RPHMotionPreference;/, '') +
    '\nglobalThis.__motionApi = { prefersReducedMotion, motionDuration, onMotionPreferenceChange };';
  vm.runInContext(runnable, context, { filename: 'motion-preference.mjs' });

  const { prefersReducedMotion, motionDuration, onMotionPreferenceChange } = context.__motionApi;
  const RPHMotionPreference = context.RPHMotionPreference;

  // matchMedia is lazily created exactly once with the canonical query.
  assert.equal(listeners.length, 0);
  assert.equal(prefersReducedMotion(), false);
  assert.equal(motionDuration(150), 150);
  assert.equal(prefersReducedMotion(), false);
  assert.equal(listeners.length, 1);
  assert.equal(listeners[0], '(prefers-reduced-motion: reduce)');
  assert.equal(prefersReducedMotion(), false);
  assert.equal(listeners.length, 1, 'matchMedia must be a singleton');

  // Subscribers are notified on flips and can detach.
  const seen = [];
  const detach = onMotionPreferenceChange((reduced) => seen.push(reduced));
  fakeQuery.matches = true;
  for (const fn of changeListeners) fn();
  assert.deepEqual(seen, [true]);
  assert.equal(prefersReducedMotion(), true);
  assert.equal(motionDuration(150), 0, 'durations collapse to 0 while reduced');
  detach();
  fakeQuery.matches = false;
  for (const fn of changeListeners) fn();
  assert.equal(seen.length, 1, 'detached listeners stay silent');
  assert.equal(prefersReducedMotion(), false);

  // The mount is the same object on the vm global and the fake window.
  assert.equal(RPHMotionPreference, context.window.RPHMotionPreference);
});
