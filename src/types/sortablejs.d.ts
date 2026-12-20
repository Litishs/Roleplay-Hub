// SortableJS ships no types and no @types package is installed. Only what the
// source calls is declared: the options the flat-list wiring and
// PresetsPanel.vue pass, and destroy(). Any other option passes through the
// open index signature.

declare module 'sortablejs' {
    export interface SortableEvent {
        oldIndex: number | undefined;
        newIndex: number | undefined;
    }

    export interface SortableOptions {
        handle?: string;
        animation?: number;
        onEnd?: (event: SortableEvent) => void;
        [option: string]: unknown;
    }

    class Sortable {
        constructor(element: HTMLElement, options?: SortableOptions);
        destroy(): void;
    }

    export default Sortable;
}
