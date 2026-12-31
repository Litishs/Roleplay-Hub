// pointer-list-sortable — pointer-based drag sorting for the world-info and
// preset entry rows while their panel is in the explicit sort mode
// (entry-list redesign, plan A, 2026-12-31).
//
// Sort mode replaces both legacy reorder paths in those panels: the per-card
// ▲▼ buttons (mobile) and the desktop-only Sortable.js drag. The touch
// conflict that killed drag before (2026-12-06 device finding) was not
// drag-vs-scroll per se but two intents sharing one gesture; sort mode
// separates them. The grip strip carries touch-action:none, so a touch drag
// starts only from the grip and the rest of the row still scrolls the list;
// a mouse can drag from anywhere on the row (mouse drags never fought
// scrolling). Rows are uniform height in sort mode (single-line names), which
// the slot math relies on.
//
// The container must hold only the sortable rows, one element per item, and
// each row must carry the .entry-sort-row class (EntryListRow.vue does).
//
// Contract locks: tests/pointer-list-sortable.test.mjs,
// tests/preset-groups-contract.test.mjs.

import { motionDuration } from './motion-preference.mjs';

/**
 * The floating state of one active drag. `null` when no drag is running.
 *
 * @typedef {Object} PointerDragState
 * @property {number} pointerId Only this pointer drives the drag.
 * @property {HTMLElement} row The dragged row.
 * @property {HTMLElement[]} rows Row snapshot taken at drag start.
 * @property {number} index The dragged row's start index.
 * @property {number} target The slot the row would land in if released now.
 * @property {number} startY Pointer Y at pointerdown, in client coordinates.
 * @property {number} y Latest pointer Y, in client coordinates.
 * @property {boolean} moved Whether the pointer crossed the drag threshold.
 * @property {number} firstTop Top of the first row in scroll-content coordinates.
 * @property {number} grabOffset Pointer Y minus row top, at drag start.
 * @property {number} pitch Uniform row height (single-line sort rows).
 * @property {number} raf The edge auto-scroll rAF handle.
 */

/**
 * The slot a dragged row lands in. `target` is the dragged row's final index
 * after the commit splice: removing it at `index` and re-inserting at
 * `target` reproduces the on-screen slot order.
 *
 * @param {{ index: number, count: number, pitch: number, firstTop: number, grabOffset: number, contentY: number }} input
 * `contentY` is the pointer position in scroll-content coordinates (client Y
 * minus the scroll parent's viewport top, plus its scrollTop).
 * @returns {number} The final index for the dragged row, clamped to the list.
 */
export const computeDropIndex = ({ index, count, pitch, firstTop, grabOffset, contentY }) => {
    if (count < 2 || pitch <= 0) return index;
    const slotTop = contentY - grabOffset;
    const target = Math.round((slotTop - firstTop) / pitch);
    return Math.max(0, Math.min(count - 1, target));
};

/**
 * The nearest ancestor that actually scrolls (or the document). Used for the
 * edge auto-scroll and the scroll-content coordinate space.
 *
 * @param {HTMLElement} element
 * @returns {HTMLElement | Element}
 */
const findScrollParent = (element) => {
    let node = element.parentElement;
    while (node && node !== document.body && node.scrollHeight <= node.clientHeight) {
        node = node.parentElement;
    }
    return node || document.documentElement;
};

/**
 * @typedef {Object} PointerListSortableOptions
 * @property {HTMLElement} container Holds only the sortable rows.
 * @property {(from: number, to: number) => void} onReorder Commits a finished
 * drag: splice the item from `from` to `to`, update the reactive list, save.
 * @property {number} [animationMs] Settle duration for the dropped row;
 * 0 (reduced motion) commits immediately.
 * @property {string} [gripSelector] Touch drags may only start inside this
 * selector; mouse drags start anywhere on a row.
 */

/**
 * Binds pointer drag sorting to `container`. Returns a controller; call
 * `destroy()` when sort mode ends (or the list re-renders) to drop the
 * listeners and abort any drag still in flight.
 *
 * @param {PointerListSortableOptions} options
 * @returns {{ destroy: () => void }}
 */
export const createPointerListSortable = ({ container, onReorder, animationMs = motionDuration(180), gripSelector = '.entry-sort-grip' }) => {
    /** @type {PointerDragState | null} */
    let state = null;
    const scrollParent = findScrollParent(container);

    /**
     * @param {number} y Client Y.
     * @returns {number} The same position measured inside the scroll content.
     */
    const toContentY = (y) => {
        const view = scrollParent === document.documentElement
            ? { top: 0 }
            : /** @type {HTMLElement} */ (scrollParent).getBoundingClientRect();
        const scrollTop = scrollParent === document.documentElement
            ? window.scrollY
            : scrollParent.scrollTop;
        return y - view.top + scrollTop;
    };

    /** Slides the siblings around `state.target`, leaving the dragged row to the caller. */
    const paintSiblings = () => {
        const drag = state;
        if (!drag || !drag.moved) return;
        const rows = drag.rows;
        for (let i = 0; i < rows.length; i++) {
            if (i === drag.index) continue;
            const base = i < drag.index ? i : i - 1;
            const slot = base >= drag.target ? base + 1 : base;
            rows[i].style.transform = 'translateY(' + ((slot - i) * drag.pitch) + 'px)';
        }
    };

    /** The dragged row follows the pointer (not the quantized slot). */
    const paintDraggedFollow = () => {
        const drag = state;
        if (!drag || !drag.moved) return;
        const slotTop = toContentY(drag.y) - drag.grabOffset;
        drag.row.style.transform = 'translateY(' + (slotTop - (drag.firstTop + drag.index * drag.pitch)) + 'px)';
    };

    /** Edge auto-scroll + slot repaint, on rAF while a drag is active. */
    const tick = () => {
        const drag = state;
        if (!drag || !drag.moved) return;
        const edge = 78;
        const rect = scrollParent === document.documentElement
            ? { top: 0, bottom: window.innerHeight }
            : /** @type {HTMLElement} */ (scrollParent).getBoundingClientRect();
        if (drag.y < rect.top + edge) {
            scrollParent.scrollTop -= Math.min(24, Math.max(3, (rect.top + edge - drag.y) * 0.25));
        } else if (drag.y > rect.bottom - edge) {
            scrollParent.scrollTop += Math.min(24, Math.max(3, (drag.y - (rect.bottom - edge)) * 0.25));
        }
        drag.target = computeDropIndex({
            index: drag.index,
            count: drag.rows.length,
            pitch: drag.pitch,
            firstTop: drag.firstTop,
            grabOffset: drag.grabOffset,
            contentY: toContentY(drag.y)
        });
        paintSiblings();
        paintDraggedFollow();
        drag.raf = requestAnimationFrame(tick);
    };

    /** @param {PointerEvent} event */
    const onPointerMove = (event) => {
        const drag = state;
        if (!drag || event.pointerId !== drag.pointerId) return;
        drag.y = event.clientY;
        if (!drag.moved) {
            if (Math.abs(drag.y - drag.startY) < 6) return;
            const rects = drag.rows.map((row) => row.getBoundingClientRect());
            drag.pitch = drag.rows.length > 1
                ? rects[1].top - rects[0].top
                : rects[0].height;
            drag.firstTop = toContentY(rects[0].top);
            drag.grabOffset = drag.startY - rects[drag.index].top;
            drag.moved = true;
            drag.row.classList.add('entry-sort-row--lift');
            // The dragged row tracks the pointer directly (no transition);
            // siblings slide between slots as the target changes.
            drag.rows.forEach((row) => { if (row !== drag.row) row.style.transition = 'transform 150ms ease'; });
            drag.raf = requestAnimationFrame(tick);
        }
    };

    /** Ends the drag: settles the row into its slot, then commits via onReorder. */
    const onPointerUp = () => {
        const drag = state;
        if (!drag) return;
        state = null;
        window.removeEventListener('pointermove', onPointerMove);
        window.removeEventListener('pointerup', onPointerUp);
        window.removeEventListener('pointercancel', onPointerUp);
        if (!drag.moved) return;
        cancelAnimationFrame(drag.raf);
        // rAF is the feedback channel, not the bookkeeper: if no frame ran
        // between the last move and the release (throttled/tab-hidden), the
        // stale target would commit a no-op — recompute from the last position.
        drag.target = computeDropIndex({
            index: drag.index,
            count: drag.rows.length,
            pitch: drag.pitch,
            firstTop: drag.firstTop,
            grabOffset: drag.grabOffset,
            contentY: toContentY(drag.y)
        });
        const target = drag.target;
        const commit = () => {
            drag.rows.forEach((row) => {
                row.classList.remove('entry-sort-row--lift');
                row.style.transition = '';
                row.style.transform = '';
            });
            onReorder(drag.index, target);
        };
        if (animationMs <= 0) {
            commit();
            return;
        }
        // Settle: the dropped row glides from under the pointer into its slot.
        drag.row.style.transition = 'transform ' + animationMs + 'ms ease';
        paintSiblings();
        drag.row.style.transform = 'translateY(' + ((target - drag.index) * drag.pitch) + 'px)';
        setTimeout(commit, animationMs + 30);
    };

    /** @param {PointerEvent} event */
    const onPointerDown = (event) => {
        if (state || event.button !== 0 && event.pointerType === 'mouse') return;
        const target = event.target instanceof Element ? event.target : null;
        const row = target ? /** @type {HTMLElement | null} */ (target.closest('.entry-sort-row')) : null;
        if (!row || row.parentElement !== container) return;
        // Touch drags start only at the grip; anywhere else the gesture keeps
        // scrolling the list (the 2026-12-06 conflict, resolved by intent).
        if (event.pointerType === 'touch' && !(target && target.closest(gripSelector))) return;
        const rows = /** @type {HTMLElement[]} */ (Array.from(container.children));
        const index = rows.indexOf(row);
        if (index < 0 || rows.length < 2) return;
        event.preventDefault();
        state = {
            pointerId: event.pointerId,
            row,
            rows,
            index,
            target: index,
            startY: event.clientY,
            y: event.clientY,
            moved: false,
            firstTop: 0,
            grabOffset: 0,
            pitch: 0,
            raf: 0
        };
        window.addEventListener('pointermove', onPointerMove);
        window.addEventListener('pointerup', onPointerUp);
        window.addEventListener('pointercancel', onPointerUp);
    };

    container.addEventListener('pointerdown', onPointerDown);

    return {
        destroy: () => {
            if (state) {
                cancelAnimationFrame(state.raf);
                state.rows.forEach((row) => {
                    row.classList.remove('entry-sort-row--lift');
                    row.style.transition = '';
                    row.style.transform = '';
                });
                state = null;
            }
            container.removeEventListener('pointerdown', onPointerDown);
            window.removeEventListener('pointermove', onPointerMove);
            window.removeEventListener('pointerup', onPointerUp);
            window.removeEventListener('pointercancel', onPointerUp);
        }
    };
};
