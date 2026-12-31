// entry-list-sort — pure helpers for the entry-list sort-mode snapshot
// (2027-01-01).
//
// Sort mode applies a reorder to the reactive list live (the drag engine
// splices the real list), so the panel keeps a snapshot of the order taken
// on entry to tell "changed" from "unchanged" when Back is pressed and to
// put the original order back when the user chooses to discard.
// Contract locks: tests/entry-list-sort-back-contract.test.mjs.

/**
 * A shallow copy of the list order taken on entering sort mode. Reorder
 * splices keep the item object references, so identity comparison is enough.
 *
 * @typedef {unknown[]} SortSnapshot
 */

/**
 * @param {unknown[] | undefined | null} list
 * @returns {SortSnapshot}
 */
export const takeSortSnapshot = (list) => (Array.isArray(list) ? list.slice() : []);

/**
 * True when the list no longer holds the same items in the snapshot order.
 *
 * @param {unknown[] | undefined | null} list
 * @param {SortSnapshot | null} snapshot
 * @returns {boolean}
 */
export const isSortOrderChanged = (list, snapshot) => {
    if (!Array.isArray(snapshot)) return false;
    const current = Array.isArray(list) ? list : [];
    if (current.length !== snapshot.length) return true;
    for (let index = 0; index < current.length; index += 1) {
        if (current[index] !== snapshot[index]) return true;
    }
    return false;
};

/**
 * The original order to put back when the user discards their sort changes.
 *
 * @param {SortSnapshot | null} snapshot
 * @returns {unknown[]}
 */
export const restoreSortSnapshot = (snapshot) => (Array.isArray(snapshot) ? snapshot.slice() : []);
