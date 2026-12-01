// First-mount stagger coordination (motion plan P4, 2026-12-01).
//
// The staggered surfaces (home conversation list, workshop hub cards,
// extensions hub cards, settings group cards, API provider chips) each play
// their batch entrance ONCE per app session. Flags are per surface: re-entering
// a view (component remount) never replays that surface's domino run, while a
// surface never visited yet still gets its first-run entrance. Plain state, no
// reactivity — each surface snapshots its flag into a ref at setup.

const done = new Set();

// True while the named surface may still play its first-mount entrance.
export const staggerWindowOpen = (surface) => !done.has(surface);

// Close a surface's window after its first run finished animating.
export const endStaggerWindow = (surface) => done.add(surface);
