// Page-level overlays for the Android back key (2026-12-26 model pool).
//
// app.mjs owns the back-button stack, but it only sees root-scope flags. A
// page with overlays of its own (the provider pane's sheets and its
// narrow-screen drill-in view, the chat header's 对话设置 panel) registers a
// probe here; the stack asks the newest probe before any root overlay, so
// backing out of a sheet never leaves the page. A probe is a pair
// [isOpen, close]: `close` dismisses one layer, so a second press reaches
// the layer beneath.
//
// Pattern contract (tests/provider-pane.test.mjs): no Vue, no DOM.

/** @typedef {[() => boolean, () => void]} PageOverlayProbe */

/** @type {PageOverlayProbe[]} */
const probes = [];

/**
 * Register a probe. The returned function unregisters it; a page calls that
 * when it unmounts so a hidden page never claims a back press.
 *
 * @param {PageOverlayProbe} probe
 * @returns {() => void}
 */
export const registerPageOverlay = (probe) => {
    probes.push(probe);
    let registered = true;
    return () => {
        if (!registered) return;
        registered = false;
        const index = probes.indexOf(probe);
        if (index >= 0) probes.splice(index, 1);
    };
};

/**
 * @returns {boolean} true while any registered overlay has a layer open.
 */
export const pageOverlayOpen = () => probes.some(([isOpen]) => isOpen());

/**
 * Close the newest open layer.
 *
 * @returns {boolean} false when nothing was open.
 */
export const closePageOverlay = () => {
    for (let index = probes.length - 1; index >= 0; index -= 1) {
        if (probes[index][0]()) {
            probes[index][1]();
            return true;
        }
    }
    return false;
};

/** Test seam: forget every probe. */
export const resetPageOverlays = () => {
    probes.length = 0;
};
