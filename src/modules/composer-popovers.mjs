// composer-popovers — mutual exclusivity for the composer's two popovers.
//
// 「对话设置」 and 「选择模型」 sit side by side in the same tool strip and
// both raise a panel upwards, so opening one must close the other (2026-12-27
// maintainer feedback). Plain pub-sub: the two components stay decoupled, no
// Vue, no DOM.
//
// Contract locks: tests/model-picker.test.mjs.

const listeners = new Set();

/**
 * Announce that the popover `source` is opening; receivers close themselves
 * unless the announcement is their own.
 *
 * @param {string} source
 */
export function notifyComposerPopoverOpen(source) {
    listeners.forEach((listener) => listener(source));
}

/**
 * Subscribe to popover-open announcements.
 *
 * @param {(source: string) => void} listener
 * @returns {() => void} Unsubscribe.
 */
export function onComposerPopoverOpen(listener) {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
}
