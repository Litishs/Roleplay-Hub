// when-element-appears: the wait for an element that is not in the document
// yet — the case of a view whose panel is an async component (the Sortable
// wiring of the regex list, 2026-12-20).
import test from 'node:test';
import assert from 'node:assert/strict';
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { DEFAULT_WAIT_MS, whenElementAppears } from '../src/modules/when-element-appears.mjs';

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
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const append = (parent, html) => {
    parent.insertAdjacentHTML('beforeend', html);
    return parent.lastElementChild;
};
// A fresh container per test; removed again whether the test passes or not
// (an element left behind by a failed test would still answer to the same id).
const sandbox = (t) => {
    const root = document.createElement('div');
    document.body.appendChild(root);
    t.after(() => root.remove());
    return root;
};
const recorded = () => {
    const calls = [];
    return { calls, callback: (element) => calls.push(element) };
};

test('the default wait is ten seconds: roomy enough for a slow first chunk load', async (t) => {
    assert.equal(DEFAULT_WAIT_MS, 10000);
    // Without an explicit timeout the default is what the wait uses: an
    // element that takes a moment is still reported.
    const root = sandbox(t);
    const { calls, callback } = recorded();
    whenElementAppears('target', callback, { root });
    append(root, '<ul id="target"></ul>');
    await settle();
    assert.equal(calls.length, 1);
});

test('calls back at once when the element is already there', (t) => {
    const root = sandbox(t);
    const { calls, callback } = recorded();
    const existing = append(root, '<ul id="target"></ul>');
    const stop = whenElementAppears('target', callback, { root });
    assert.deepEqual(calls, [existing], 'the callback ran synchronously with the element');
    stop();
    assert.deepEqual(calls, [existing], 'stopping afterwards changes nothing');
});

test('calls back once when the element appears later, however deep', async (t) => {
    const root = sandbox(t);
    const { calls, callback } = recorded();
    whenElementAppears('target', callback, { root });
    await settle();
    assert.deepEqual(calls, [], 'nothing to report yet');
    const element = append(append(append(root, '<section></section>'), '<div></div>'), '<ul id="target"></ul>');
    await settle();
    assert.deepEqual(calls, [element], 'reported when it shows up, with the element itself');
});

test('waits through mutations that do not bring the element', async (t) => {
    const root = sandbox(t);
    const { calls, callback } = recorded();
    whenElementAppears('target', callback, { root });
    append(root, '<ul id="other"></ul>');
    append(root, '<span class="target"></span>');
    await settle();
    assert.deepEqual(calls, [], 'a look-alike id and a matching class are not the element');
    const element = append(root, '<ul id="target"></ul>');
    await settle();
    assert.deepEqual(calls, [element]);
});

test('stops watching once it has reported: the same id coming back is not reported again', async (t) => {
    const root = sandbox(t);
    const { calls, callback } = recorded();
    whenElementAppears('target', callback, { root });
    const first = append(root, '<ul id="target"></ul>');
    await settle();
    assert.deepEqual(calls, [first]);
    first.remove();
    append(root, '<ul id="target"></ul>');
    append(root, '<li></li>');
    await settle();
    assert.deepEqual(calls, [first], 'one report only');
});

test('gives up when the element does not come in time', async (t) => {
    const root = sandbox(t);
    const { calls, callback } = recorded();
    whenElementAppears('target', callback, { root, timeoutMs: 20 });
    await wait(60);
    append(root, '<ul id="target"></ul>');
    await settle();
    assert.deepEqual(calls, [], 'too late: the wait had ended');
});

test('still reports an element that comes just before the timeout', async (t) => {
    const root = sandbox(t);
    const { calls, callback } = recorded();
    whenElementAppears('target', callback, { root, timeoutMs: 500 });
    await wait(30);
    const element = append(root, '<ul id="target"></ul>');
    await settle();
    assert.deepEqual(calls, [element]);
});

test('the returned function stops the wait', async (t) => {
    const root = sandbox(t);
    const { calls, callback } = recorded();
    const stop = whenElementAppears('target', callback, { root });
    stop();
    append(root, '<ul id="target"></ul>');
    await settle();
    assert.deepEqual(calls, [], 'cancelled before the element came');
});

test('looks only under the given root', async (t) => {
    const root = sandbox(t);
    const outside = sandbox(t);
    const { calls, callback } = recorded();
    whenElementAppears('target', callback, { root });
    append(outside, '<ul id="target"></ul>');
    await settle();
    assert.deepEqual(calls, [], 'the same id elsewhere is not this root\'s element');
    const element = append(root, '<ul id="target"></ul>');
    await settle();
    assert.deepEqual(calls, [element]);
});

test('the whole document is the root by default', async (t) => {
    const holder = sandbox(t);
    const { calls, callback } = recorded();
    whenElementAppears('document-target', callback, { timeoutMs: 500 });
    const element = append(holder, '<ul id="document-target"></ul>');
    await settle();
    assert.deepEqual(calls, [element]);
});
