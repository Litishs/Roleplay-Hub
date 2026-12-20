// flat-list-sortable — drag sorting for the flat regex / world-info lists on
// a desktop viewport (moved out of app.mjs on 2026-12-20, together with the
// fix for the first visit).
//
// Desktop (>=640px) only, matching PresetsPanel (2026-12-06): touch drag
// fights scrolling on phones and is hard to discover, so mobile sorts with
// the in-card up/down buttons instead.
//
// The list is bound once it is in the document, not on the next tick. The
// regex panel is an async component: on its first visit its chunk is still
// loading when the view changes, so the single attempt on the next tick found
// nothing and the list stayed unsortable until the user left and came back
// (the world-info panel is imported synchronously, which is why only regex did).
//
// Contract locks: tests/flat-list-sortable.test.mjs,
// tests/preset-groups-contract.test.mjs.

import Sortable from 'sortablejs';
import { isDragSortViewport } from './utils.mjs';
import { motionDuration } from './motion-preference.mjs';
import { whenElementAppears } from './when-element-appears.mjs';

/**
 * What the wiring needs from a Sortable instance.
 *
 * @typedef {Object} SortableInstance
 * @property {() => void} destroy
 */

/**
 * The real class by default; the tests pass a stand-in.
 *
 * @typedef {new (element: HTMLElement, options: import('sortablejs').SortableOptions) => SortableInstance} SortableConstructor
 */

/**
 * @typedef {Object} FlatListSortableOptions
 * @property {string} elementId The id of the list container.
 * @property {{ value: unknown[] }} items The reactive list; spliced in place when an item is dropped.
 * @property {() => void} save Called after a reorder.
 * @property {SortableConstructor} [sortable] The class to instantiate.
 * @property {() => boolean} [desktopOnly] Whether drag sorting is on for this viewport.
 */

/**
 * Binds drag sorting to `#elementId` once the list is in the document. Safe
 * to call on every visit of the view: a list that is already bound is left
 * alone, and a list that never shows up is forgotten when the wait times out.
 *
 * @param {FlatListSortableOptions} options
 * @returns {void}
 */
export const bindFlatListSortable = ({ elementId, items, save, sortable = Sortable, desktopOnly = isDragSortViewport }) => {
    if (!desktopOnly()) return;
    whenElementAppears(elementId, (element) => {
        // Sortable needs an HTMLElement (dataset, style); a list container is one.
        if (!(element instanceof HTMLElement)) return;
        // Guard against re-binding on every view re-entry (duplicate
        // Sortable instances would fire onEnd several times per drag).
        if (element.dataset.rphSortable === '1') return;
        element.dataset.rphSortable = '1';
        new sortable(element, {
            handle: '.cursor-move',
            // Reduced-motion users get an instant reorder (motion plan P0).
            animation: motionDuration(150),
            onEnd: ({ oldIndex, newIndex }) => {
                const movedElement = element.children[newIndex];
                element.insertBefore(
                    movedElement,
                    element.children[oldIndex < newIndex ? oldIndex : oldIndex + 1]
                );
                const item = items.value.splice(oldIndex, 1)[0];
                items.value.splice(newIndex, 0, item);
                save();
            }
        });
    });
};
