// flat-list-sortable: the drag wiring of the flat regex / world-info lists —
// when it binds, when it stays out of the way, and what a drop does. The
// first-visit case is the 2026-12-20 fix: the regex panel is an async
// component, so its list is not in the document when the view changes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { bindFlatListSortable } from '../src/modules/flat-list-sortable.mjs';
import { motionDuration } from '../src/modules/motion-preference.mjs';

// happy-dom's GlobalRegistrator replaces the global timers with Window-level
// ones that lack `.unref()`, which some Node tooling calls. Preserve the Node
// originals and restore them right after registration (same as
// component-mount.test.mjs).
const nodeTimers = {
    setTimeout: globalThis.setTimeout,
    clearTimeout: globalThis.clearTimeout,
    setInterval: globalThis.setInterval,
    clearInterval: globalThis.clearInterval,
    queueMicrotask: globalThis.queueMicrotask
};
GlobalRegistrator.register();
Object.assign(globalThis, nodeTimers);

// Mutation records are delivered after the current task; a few timer turns
// cover that without depending on how happy-dom schedules them.
const settle = async (rounds = 4) => {
    for (let round = 0; round < rounds; round++) await new Promise((resolve) => setTimeout(resolve, 0));
};

// A stand-in for Sortable: records what it was asked to do.
const fakeSortable = () => {
    const instances = [];
    const Sortable = class {
        constructor(element, options) {
            this.element = element;
            this.options = options;
            instances.push(this);
        }
        destroy() {}
    };
    return { instances, sortable: Sortable };
};
const desktop = () => true;
const phone = () => false;

// A fresh container per test; removed again whether the test passes or not
// (a list left behind by a failed test would still answer to the same id).
const sandbox = (t) => {
    const root = document.createElement('div');
    document.body.appendChild(root);
    t.after(() => root.remove());
    return root;
};
// A list container with three cards, each with a drag handle, as the panels render.
const list = (root, id = 'flat-list') => {
    root.insertAdjacentHTML('beforeend',
        `<ul id="${id}"><li><span class="cursor-move"></span>a</li><li><span class="cursor-move"></span>b</li><li><span class="cursor-move"></span>c</li></ul>`);
    return root.querySelector(`#${id}`);
};
const names = (element) => [...element.children].map((child) => child.textContent);
const bindOptions = (overrides) => ({ elementId: 'flat-list', items: { value: ['a', 'b', 'c'] }, save: () => {}, ...overrides });

// What Sortable has done to the DOM by the time onEnd runs: the dragged node
// already sits at its new position.
const dropLikeSortable = (element, oldIndex, newIndex) => {
    const moved = element.children[oldIndex];
    moved.remove();
    element.insertBefore(moved, element.children[newIndex] ?? null);
};

test('does nothing on a viewport without drag sorting', (t) => {
    const { instances, sortable } = fakeSortable();
    const element = list(sandbox(t));
    bindFlatListSortable(bindOptions({ sortable, desktopOnly: phone }));
    assert.equal(element.dataset.rphSortable, undefined, 'the list is left unmarked');
    assert.equal(instances.length, 0, 'nothing was instantiated');
});

test('binds a list that is already in the document (a synchronous panel)', (t) => {
    const { instances, sortable } = fakeSortable();
    const element = list(sandbox(t));
    bindFlatListSortable(bindOptions({ sortable, desktopOnly: desktop }));
    assert.equal(instances.length, 1);
    assert.equal(instances[0].element, element);
    assert.equal(instances[0].options.handle, '.cursor-move', 'only the handle starts a drag, so the rest of the card stays clickable');
    assert.equal(element.dataset.rphSortable, '1');
});

test('binds a list that mounts after the call (an async panel on its first visit)', async (t) => {
    const root = sandbox(t);
    const { instances, sortable } = fakeSortable();
    // The view has changed, the panel's chunk is still loading: no list yet.
    bindFlatListSortable(bindOptions({ sortable, desktopOnly: desktop }));
    await settle();
    assert.equal(instances.length, 0, 'nothing to bind yet');
    const element = list(root);
    await settle();
    assert.equal(instances.length, 1, 'bound as soon as the list is in the document');
    assert.equal(instances[0].element, element);
    assert.equal(element.dataset.rphSortable, '1');
});

test('leaves a bound list alone when the view is entered again', async (t) => {
    const root = sandbox(t);
    const { instances, sortable } = fakeSortable();
    bindFlatListSortable(bindOptions({ sortable, desktopOnly: desktop }));
    list(root);
    await settle();
    bindFlatListSortable(bindOptions({ sortable, desktopOnly: desktop }));
    bindFlatListSortable(bindOptions({ sortable, desktopOnly: desktop }));
    await settle();
    assert.equal(instances.length, 1, 'one instance: a second one would fire onEnd twice per drag');
});

test('two calls while the list is still mounting still bind it once', async (t) => {
    const root = sandbox(t);
    const { instances, sortable } = fakeSortable();
    bindFlatListSortable(bindOptions({ sortable, desktopOnly: desktop }));
    bindFlatListSortable(bindOptions({ sortable, desktopOnly: desktop }));
    list(root);
    await settle();
    assert.equal(instances.length, 1);
});

// A drop, as the panels see it: Sortable has moved the node, onEnd puts it
// back where it was (the state decides the order, Vue re-renders the list),
// reorders the list and saves.
const drop = (t, oldIndex, newIndex) => {
    const { instances, sortable } = fakeSortable();
    const element = list(sandbox(t));
    const items = { value: ['a', 'b', 'c'] };
    let saves = 0;
    bindFlatListSortable(bindOptions({ sortable, desktopOnly: desktop, items, save: () => { saves += 1; } }));
    dropLikeSortable(element, oldIndex, newIndex);
    const movedOrder = ['a', 'b', 'c'].filter((_, index) => index !== oldIndex);
    movedOrder.splice(newIndex, 0, ['a', 'b', 'c'][oldIndex]);
    assert.deepEqual(names(element), movedOrder, 'precondition: Sortable has moved the node before onEnd runs');
    instances[0].options.onEnd({ oldIndex, newIndex });
    return { element, items, saves };
};

test('a drop downward restores the DOM, reorders the list and saves', (t) => {
    const { element, items, saves } = drop(t, 0, 2);
    assert.deepEqual(names(element), ['a', 'b', 'c'], 'the node Sortable moved is put back, so Vue renders the new order from the state');
    assert.deepEqual(items.value, ['b', 'c', 'a']);
    assert.equal(saves, 1);
});

test('a drop upward restores the DOM, reorders the list and saves', (t) => {
    const { element, items, saves } = drop(t, 2, 0);
    assert.deepEqual(names(element), ['a', 'b', 'c']);
    assert.deepEqual(items.value, ['c', 'a', 'b']);
    assert.equal(saves, 1);
});

test('a drop that ends where it started changes nothing and still saves', (t) => {
    const { element, items, saves } = drop(t, 1, 1);
    assert.deepEqual(names(element), ['a', 'b', 'c']);
    assert.deepEqual(items.value, ['a', 'b', 'c']);
    assert.equal(saves, 1, 'same as before the move: the handler does not special-case a no-op drop');
});

test('the easing follows the reduced-motion preference', (t) => {
    const { instances, sortable } = fakeSortable();
    list(sandbox(t));
    bindFlatListSortable(bindOptions({ sortable, desktopOnly: desktop }));
    assert.equal(instances[0].options.animation, motionDuration(150));
});
