// host-theme — the applied theme of the host page, as the CSS sees it.
//
// The one source of truth is the `data-theme` attribute on <html> (written by
// the boot script in index.html and by applyTheme in app.mjs). A sandboxed
// srcdoc frame inherits nothing across its boundary, so a document that has to
// match the host's colour scheme has to be rebuilt when the theme flips; this
// module tells its subscribers when that happens.
//
// Contract locks: tests/host-theme.test.mjs.

/**
 * True while the host page is in dark theme.
 *
 * @returns {boolean}
 */
export const isHostDarkTheme = () => document.documentElement.getAttribute('data-theme') === 'dark';

/** @type {Set<() => void>} */
const subscribers = new Set();

/** Created with the first subscriber, dropped with the last one. @type {MutationObserver | null} */
let observer = null;

/**
 * Runs `callback` whenever the applied theme changes. One attribute observer
 * serves every subscriber. The callback also runs when the attribute is
 * rewritten with the same value, so subscribers compare for themselves.
 *
 * @param {() => void} callback
 * @returns {() => void} Stops the subscription. Safe to call more than once.
 */
export const subscribeHostTheme = (callback) => {
    subscribers.add(callback);
    if (!observer) {
        observer = new MutationObserver(() => subscribers.forEach((notify) => notify()));
        observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    }
    return () => {
        subscribers.delete(callback);
        if (subscribers.size === 0 && observer) {
            observer.disconnect();
            observer = null;
        }
    };
};
