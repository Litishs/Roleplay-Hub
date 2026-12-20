// when-element-appears — run something once an element with a given id is in
// the document: now if it is already there, otherwise when it shows up.
//
// A view whose panel is an async component renders nothing on its first visit
// until the chunk has loaded, so a one-shot "nextTick, then getElementById"
// finds no list. The Sortable wiring of the regex list relied on exactly that
// and skipped the first visit (2026-12-20). Waiting for the element covers
// both kinds of panel: a synchronous one inserts the list in the same flush,
// an asynchronous one a moment later.
//
// Contract locks: tests/when-element-appears.test.mjs.

/**
 * @typedef {Object} WhenElementAppearsOptions
 * @property {Document | Element} [root] Where to look. The whole document by
 *   default.
 * @property {number} [timeoutMs] How long to keep waiting for an element that
 *   never comes (the user left the view before the chunk loaded). The wait
 *   then ends silently. `DEFAULT_WAIT_MS` by default.
 */

/**
 * How long to wait for an element that has not shown up yet. The first load
 * of a panel's chunk takes a few seconds on an old phone; ten is roomy.
 * @type {number}
 */
export const DEFAULT_WAIT_MS = 10000;

/**
 * Calls `callback` once with the element whose id is `id`, as soon as it
 * exists under `root`. Nothing is called if it does not show up in time.
 *
 * @param {string} id
 * @param {(element: Element) => void} callback
 * @param {WhenElementAppearsOptions} [options]
 * @returns {() => void} Stops waiting. A no-op once the callback has run.
 */
export const whenElementAppears = (id, callback, { root = document, timeoutMs = DEFAULT_WAIT_MS } = {}) => {
    const find = () => root.querySelector(`#${id}`);
    const present = find();
    if (present) {
        callback(present);
        return () => {};
    }
    const observer = new MutationObserver(() => {
        const element = find();
        if (!element) return;
        observer.disconnect();
        clearTimeout(timer);
        callback(element);
    });
    const timer = setTimeout(() => observer.disconnect(), timeoutMs);
    observer.observe(root, { childList: true, subtree: true });
    return () => {
        observer.disconnect();
        clearTimeout(timer);
    };
};
