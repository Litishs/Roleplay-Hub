import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';

class FakeElement {
  // no ancestor matches in this fake page unless a frame says otherwise
  closest() { return null; }
}

class FakeFrame extends FakeElement {
  constructor(source, extraClass = '', inDock = false) {
    super();
    this._srcdoc = source;
    this.originalSource = source;
    // Every srcdoc assignment re-navigates a real frame, so they are counted.
    this.navigations = 0;
    this.style = {};
    this.isConnected = true;
    this.classes = new Set(['executable-html-frame', ...(extraClass ? [extraClass] : [])]);
    this.classList = {
      contains: name => this.classes.has(name),
      add: name => this.classes.add(name),
      remove: name => this.classes.delete(name)
    };
    // a frame mounted inside the status dock's sheet
    this.closest = selector => (inDock && selector === '.status-dock' ? {} : null);
  }

  get srcdoc() { return this._srcdoc; }
  set srcdoc(value) { this._srcdoc = value; this.navigations += 1; }
  getAttribute(name) { return name === 'srcdoc' ? this._srcdoc : null; }
  setAttribute(name, value) { this[name] = value; }
  getBoundingClientRect() { return { height: 180 }; }
  querySelectorAll() { return []; }
}

// Loads runtime-policy + the lifecycle in one vm context and hands back the
// page-side fakes the module reaches for.
const boot = async (frames) => {
  let intersectionCallback;
  class FakeIntersectionObserver {
    constructor(callback) { intersectionCallback = callback; }
    observe() {}
  }
  class FakeMutationObserver { observe() {} }
  const body = new FakeElement();
  body.querySelectorAll = () => frames;
  const document = { readyState: 'complete', body };
  const window = {};
  const context = vm.createContext({
    window,
    document,
    HTMLElement: FakeElement,
    HTMLIFrameElement: FakeFrame,
    IntersectionObserver: FakeIntersectionObserver,
    MutationObserver: FakeMutationObserver
  });
  window.IntersectionObserver = FakeIntersectionObserver;

  for (const path of ['src/modules/runtime-policy.mjs', 'src/modules/html-frame-lifecycle.mjs']) {
    const source = await readFile(new URL(`../${path}`, import.meta.url), 'utf8');
    const cleanSource = source.replace(/^export\s*\{([^}]*)\};\s*$/m, (_, exports) => {
      return exports.split(',').map(s => { const n = s.trim(); return 'window.' + n + ' = ' + n + ';\nglobalThis.' + n + ' = ' + n + ';'; }).join('\n');
    }).replace(/^export default\s+(\S+);\s*$/m, (_, name) => { return 'window.' + name + ' = ' + name + ';\nglobalThis.' + name + ' = ' + name + ';'; });
    vm.runInContext(cleanSource, context, { filename: path });
  }
  const shown = frame => intersectionCallback([{ target: frame, isIntersecting: true }]);
  const left = frame => intersectionCallback([{ target: frame, isIntersecting: false }]);
  return { lifecycle: window.RPHFrameLifecycle, shown, left };
};

const BLANK = '<!doctype html><html><body></body></html>';

// 2026-12-15 (maintainer's report: "the card is there, its content is empty").
// The pool used to keep its cap by suspending whichever frame came first, on
// screen or not, and nothing brought such a frame back (its intersection never
// changed). A card the reader can see is now never emptied: the cap still
// holds for the pool's own bookkeeping, and a frame that cannot get a slot
// waits, loaded, for one that leaves the viewport to give its up.
test('a card on screen is never emptied for the cap: frames beyond the third wait, loaded', async () => {
  const frames = Array.from({ length: 6 }, (_, index) => new FakeFrame(`<p>${index}</p>`));
  const { lifecycle, shown } = await boot(frames);
  assert.equal(lifecycle.maxActiveFrames, 3);

  for (const frame of frames) shown(frame);
  assert.ok(lifecycle.getActiveCount() <= 3, `the pool stays within its cap (${lifecycle.getActiveCount()})`);
  for (const frame of frames) {
    assert.equal(frame.srcdoc, frame.originalSource, `frame ${frames.indexOf(frame)} still shows its card`);
    assert.equal(frame.classList.contains('html-frame-suspended'), false, 'and is not marked suspended');
  }
});

test('a waiting frame takes the slot a frame leaving the viewport gives up', async () => {
  const frames = Array.from({ length: 6 }, (_, index) => new FakeFrame(`<p>${index}</p>`));
  const { lifecycle, shown, left } = await boot(frames);
  for (const frame of frames) shown(frame);
  const activeBefore = lifecycle.getActiveCount();

  left(frames[0]);
  assert.equal(frames[0].srcdoc, BLANK, 'the frame that left the viewport is suspended');
  assert.ok(frames[0].classList.contains('html-frame-suspended'));
  assert.equal(frames[0].style.height, '180px', 'and keeps the height it had');
  assert.equal(lifecycle.getActiveCount(), activeBefore, 'its slot went to a frame that was waiting');
  const restored = frames.filter(frame => frame !== frames[0]);
  assert.ok(restored.every(frame => frame.srcdoc === frame.originalSource), 'every other frame still shows its card');
});

test('a suspended frame that comes back on screen gets its document back, once', async () => {
  const frames = Array.from({ length: 2 }, (_, index) => new FakeFrame(`<p>${index}</p>`));
  const { shown, left } = await boot(frames);
  shown(frames[0]);
  left(frames[0]);
  shown(frames[0]);
  assert.equal(frames[0].srcdoc, frames[0].originalSource);
  assert.equal(frames[0].classList.contains('html-frame-suspended'), false);
  assert.equal(frames[0].navigations, 2, 'one navigation to blank it, one to bring it back');
});

// Assigning srcdoc re-navigates a frame even when the value has not changed,
// so the old unconditional assignment blanked every card for a reload the
// moment it first came on screen.
test('activating a frame that already shows its source never reloads it', async () => {
  const frames = Array.from({ length: 3 }, (_, index) => new FakeFrame(`<p>${index}</p>`));
  const { lifecycle, shown } = await boot(frames);
  for (const frame of frames) shown(frame);
  assert.equal(lifecycle.getActiveCount(), 3);
  for (const frame of frames) assert.equal(frame.navigations, 0, 'no reload on first activation');
  shown(frames[1]);
  assert.equal(frames[1].navigations, 0, 'nor on a repeated report');
});

// The first cut of the fix let a returning frame wait for a slot like any
// other — but a returning frame is a suspended one, so it waited blank: on a
// screen of six cards, three of them stayed empty behind three that showed.
test('a blanked frame coming back on screen is restored at once, over the cap if it must', async () => {
  const frames = Array.from({ length: 4 }, (_, index) => new FakeFrame(`<p>${index}</p>`));
  const { lifecycle, shown, left } = await boot(frames);
  for (const frame of frames) shown(frame);
  assert.equal(lifecycle.getActiveCount(), 3);
  assert.equal(frames[3].srcdoc, frames[3].originalSource, 'the fourth card shows, untracked');

  left(frames[0]);
  assert.equal(frames[0].srcdoc, BLANK, 'off screen it is suspended');
  assert.equal(lifecycle.getActiveCount(), 3, 'its slot went to the card that was waiting');

  shown(frames[0]);
  assert.equal(frames[0].srcdoc, frames[0].originalSource, 'back on screen it is restored');
  assert.equal(lifecycle.getActiveCount(), 4, 'even though every other slot is held by a card on screen');
  for (const frame of frames) assert.equal(frame.srcdoc, frame.originalSource, 'no card on screen is blank');
});

// The dock's card is folded away and raised many times in a row; in the pool
// that was a suspend + reload per cycle.
test("the status dock's own card stays out of the pool", async () => {
  const plain = new FakeFrame('<p>log card</p>');
  const dock = new FakeFrame('<p>dock card</p>', 'status-dock-frame');
  const { lifecycle, shown, left } = await boot([plain, dock]);
  shown(dock);
  left(dock);
  assert.equal(dock.srcdoc, dock.originalSource, 'folding the sheet does not blank the dock card');
  assert.equal(dock.navigations, 0);
  shown(plain);
  assert.equal(lifecycle.getActiveCount(), 1, 'only the log card is pooled');
});

// A template panel the sheet mounts (through <ui-template-frame>) is a dock
// card just the same — on the maintainer's card it carries the option buttons.
test('a template panel mounted inside the dock stays out of the pool as well', async () => {
  const panel = new FakeFrame('<p>panel with option buttons</p>', '', true);
  const { lifecycle, shown, left } = await boot([panel]);
  shown(panel);
  assert.equal(lifecycle.getActiveCount(), 0, 'never pooled');
  left(panel);
  assert.equal(panel.srcdoc, panel.originalSource, 'folding the sheet does not blank it');
  assert.equal(panel.navigations, 0);
});
