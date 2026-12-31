// useEntryListSort — shared sort-mode state for the three entry-list panels
// (world-info / presets / regex; 2027-01-01).
//
// Back-button rules (maintainer request):
// - In sort mode, Back exits sort mode instead of leaving the page. If the
//   order changed since entry, a confirm dialog asks whether to keep the
//   changes (keep = leave the live order; discard = restore the snapshot).
// - Not in sort mode, Back leaves the page normally.
// - Leaving the view resets the mode, so re-entering never resumes sorting.
//
// The hardware Back key reaches this through registerPageOverlay (same probe
// pattern as the storage drill-ins); the header Back button calls requestExit
// through the panel's onHeaderBack helper. The pure snapshot helpers live in
// src/modules/entry-list-sort.mjs (type island).

import { onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { registerPageOverlay } from '../modules/page-overlay.mjs';
import { isSortOrderChanged, restoreSortSnapshot, takeSortSnapshot } from '../modules/entry-list-sort.mjs';

/**
 * @typedef {Object} EntryListSortOptions
 * @property {{ value: unknown[] }} list The reactive list the sort engine splices.
 * @property {string} view The currentView name this sort mode belongs to.
 * @property {{ value: string } | undefined} [currentView] The app's current view ref.
 * @property {(title: string, message: string, labels?: { confirmLabel?: string, cancelLabel?: string }) => Promise<boolean>} [showVueConfirmModal]
 * @property {() => void} [saveData] Persists the order after a discard restores it.
 */

/**
 * @param {EntryListSortOptions} options
 * @returns {{ active: import('vue').Ref<boolean>, target: import('vue').Ref<string | null>, enterSort: (key?: string) => void, completeSort: () => void, requestExit: () => Promise<boolean>, changed: () => boolean }}
 */
export function useEntryListSort({ list, view, currentView, showVueConfirmModal, saveData }) {
    /** @type {import('vue').Ref<boolean>} */
    const active = ref(false);
    /** @type {import('vue').Ref<string | null>} */
    const target = ref(null);
    /** @type {unknown[] | null} */
    let snapshot = null;

    const changed = () => isSortOrderChanged(list?.value, snapshot);

    /**
     * Ends the mode. `keep` leaves the live order as-is; otherwise the
     * original snapshot order is restored and saved.
     *
     * @param {boolean} keep
     */
    const finish = (keep) => {
        if (!keep && snapshot) {
            list.value = restoreSortSnapshot(snapshot);
            saveData?.();
        }
        snapshot = null;
        active.value = false;
        target.value = null;
    };

    /**
     * @param {string} [key] Sort target (the presets panel passes the group id).
     */
    const enterSort = (key = 'all') => {
        snapshot = takeSortSnapshot(list?.value);
        target.value = key;
        active.value = true;
    };

    /** The header 完成 button: keep the changes and leave sort mode. */
    const completeSort = () => {
        finish(true);
    };

    /**
     * Back while sorting: stay on the page and resolve the sort mode first.
     *
     * @returns {Promise<boolean>} true when the press was consumed by sort mode.
     */
    const requestExit = async () => {
        if (!active.value) return false;
        if (!changed()) {
            finish(true);
            return true;
        }
        let keep = true;
        if (typeof showVueConfirmModal === 'function') {
            keep = await showVueConfirmModal(
                '排序有改动',
                '排序已调整，是否保留本次改动？',
                { confirmLabel: '保留改动', cancelLabel: '放弃改动' }
            );
        }
        finish(Boolean(keep));
        return true;
    };

    const activeInView = () => active.value && (!currentView || currentView.value === view);

    /** @type {() => void} */
    let unregisterOverlay = () => {};
    onMounted(() => {
        unregisterOverlay = registerPageOverlay([
            activeInView,
            () => { requestExit(); }
        ]);
    });
    onBeforeUnmount(() => {
        unregisterOverlay();
        unregisterOverlay = () => {};
    });

    if (currentView) {
        watch(currentView, (next) => {
            if (active.value && next !== view) finish(true);
        });
    }

    return { active, target, enterSort, completeSort, requestExit, changed };
}
