// Motion preference singleton (motion plan P0, 2026-12-01).
//
// One matchMedia('(prefers-reduced-motion: reduce)') subscription shared by
// every JS-driven animation — swipe spring-back, Sortable reorder easing,
// iframe height easing, card press timers. CSS keeps its own @media blocks;
// JS code must ask this module instead of scattering matchMedia calls (motion
// plan §6: "reduced-motion JS 接入点分散 → 单例模块统一，禁散写").

const QUERY = '(prefers-reduced-motion: reduce)';

/** @type {MediaQueryList | null} */
let cachedQuery = null;
/** @type {Set<(reduced: boolean) => void>} */
const listeners = new Set();

const ensureQuery = () => {
    if (cachedQuery) return cachedQuery;
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return null;
    cachedQuery = window.matchMedia(QUERY);
    const onChange = () => {
        const reduced = prefersReducedMotion();
        for (const fn of listeners) {
            try {
                fn(reduced);
            } catch (_) { /* a broken listener must not kill the others */ }
        }
    };
    // addEventListener is standard; addListener covers old WebViews (minSdk 28
    // ships one depending on OEM update level, so keep the legacy shim).
    if (typeof cachedQuery.addEventListener === 'function') {
        cachedQuery.addEventListener('change', onChange);
    } else if (typeof cachedQuery.addListener === 'function') {
        cachedQuery.addListener(onChange);
    }
    return cachedQuery;
};

// True when the user asked the system to minimize non-essential motion.
// Outside a browser (tests, SSR-ish contexts) this answers false, i.e.
// animations behave as before.
export const prefersReducedMotion = () => {
    const mq = ensureQuery();
    return !!(mq && mq.matches);
};

/**
 * Reduced-aware duration helper: a normal duration collapses to 0 while the
 * preference is active, so callers can hand the result straight to APIs that
 * take milliseconds (Sortable's `animation`, setTimeout guards, ...).
 *
 * @param {number} normalMs
 * @returns {number} The same duration, or 0 while the preference is active.
 */
export const motionDuration = (normalMs) => (prefersReducedMotion() ? 0 : normalMs);

/**
 * Subscribe to preference flips (e.g. system-level toggle while the app is
 * open). Returns a detach function; listener exceptions are contained.
 *
 * @param {(reduced: boolean) => void} fn
 * @returns {() => void} Detaches the listener.
 */
export const onMotionPreferenceChange = (fn) => {
    if (typeof fn !== 'function') return () => {};
    listeners.add(fn);
    ensureQuery();
    return () => listeners.delete(fn);
};

const RPHMotionPreference = { prefersReducedMotion, motionDuration, onMotionPreferenceChange };
export default RPHMotionPreference;

globalThis.RPHMotionPreference = RPHMotionPreference;
if (typeof window !== 'undefined') window.RPHMotionPreference = RPHMotionPreference;
