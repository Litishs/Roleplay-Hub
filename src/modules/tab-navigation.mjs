// Tab shell for narrow screens (2026-11-23).
//
// Pure data and functions only. The reactive wiring (the watch on currentView,
// goBack, switchTab) lives in app.mjs so that every existing writer of
// currentView — templates, selectCharacter, the system back handler — keeps
// working unchanged and the Back stack cannot drift from what is on screen.
//
// Roots are the four tab pages (tab id === root view id). Everything else is a
// detail view that belongs to the tab returned by tabOfView(). Wide screens
// keep the left sidebar and do not show the hubs, but the same rules apply.

// 扩展 sits left of 工坊 (maintainer request 2026-11-24).
const TAB_ORDER = Object.freeze(['home', 'ext', 'workshop', 'settings']);

// 用量统计 belongs to 扩展 (2026-12-28): its entry row lives in the 扩展 hub,
// so Back from the page pops to that hub instead of the settings root.
const VIEW_TAB = Object.freeze({
    home: 'home', chat: 'home', characters: 'home',
    workshop: 'workshop', generator: 'workshop', square: 'workshop', novel: 'workshop',
    ext: 'ext', memory: 'ext', presets: 'ext', worldinfo: 'ext',
    regex: 'ext', uitemplates: 'ext', tools: 'ext', plugins: 'ext', usage: 'ext',
    settings: 'settings', apiconfig: 'settings', about: 'settings',
    // Storage page (storage-management line): a settings detail view, so Back
    // pops to the settings tab root.
    storage: 'settings'
});

// Only a safety net: real flows are two or three levels deep. On wide screens
// the sidebar jumps straight between views, which would otherwise grow the
// stack without bound; the oldest origin is dropped first.
const NAV_STACK_LIMIT = 10;

const tabOfView = (view) => VIEW_TAB[view] || 'home';
const isTabRoot = (view) => TAB_ORDER.includes(view);

// A stack entry is { view, from }: `view` is the page on screen, `from` is the
// page it was opened from and where Back returns to.
//
// - Landing on a tab root clears the stack.
// - `to` already being the top entry means goBack() popped it before changing
//   the view: nothing to record.
// - Opened from a page other than the current top entry (a lateral jump): the
//   old entries no longer describe how the user got here, so restart from the
//   real origin instead of appending to a stale history.
const recordViewChange = (stack, from, to, limit = NAV_STACK_LIMIT) => {
    if (to === from) return stack;
    if (isTabRoot(to)) return [];
    const top = stack[stack.length - 1];
    if (top && top.view === to) return stack;
    const base = top && top.view === from ? stack : [];
    const next = [...base, { view: to, from }];
    return next.length > limit ? next.slice(next.length - limit) : next;
};

// Direction of the narrow-screen page transition between two views (motion
// plan P2, 2026-12-01). Pure: the watcher in app.mjs only decides WHETHER to
// animate (wide screens, generation guard) — this function owns the semantics.
//
// - Tab roots sit side by side: switching between them never slides.
// - Entering any detail view pushes from the right.
// - Leaving a detail view pops back out — but only toward its OWN tab root.
//   Landing on a DIFFERENT tab's root is a tab switch, not a back.
// - detail -> detail is ambiguous from the pair alone: forward it is a push,
//   a stacked Back lands on the view beneath the leaver. `stackTop` (the nav
//   stack's top entry after goBack popped it) disambiguates: landing there
//   pops, anything else pushes.
const pageTransitionFor = (from, to, stackTop = null) => {
    if (from === to) return 'none';
    if (isTabRoot(from) && isTabRoot(to)) return 'none';
    if (!isTabRoot(to)) return to === stackTop ? 'pop' : 'push';
    return tabOfView(from) === to ? 'pop' : 'none';
};

// Direction of a bar tap between two tab roots (2026-12-03 micro slide): the
// bar order is the spatial model — a tab sitting on the right slides its
// content in from the right. Null when either side is not a tab root; every
// other pair is owned by the P2 push/pop machinery in app.mjs.
const tabSlideDirection = (from, to) => {
    if (from === to || !isTabRoot(from) || !isTabRoot(to)) return null;
    return TAB_ORDER.indexOf(to) > TAB_ORDER.indexOf(from) ? 'fwd' : 'back';
};

export { TAB_ORDER, NAV_STACK_LIMIT, tabOfView, isTabRoot, recordViewChange, pageTransitionFor, tabSlideDirection };
