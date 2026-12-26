// host-theme: the applied theme of the host page and a subscription to its
// changes (2026-12-26) — what lets a sandboxed UI template panel be rebuilt
// when the theme flips, since its document inherits nothing across the
// sandbox boundary.
//
// happy-dom provides the DOM globals (MutationObserver included). The module
// reads them at call time, so a static import is fine here.
import test from 'node:test';
import assert from 'node:assert/strict';
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { isHostDarkTheme, subscribeHostTheme } from '../src/modules/host-theme.mjs';

// happy-dom's GlobalRegistrator replaces the global timers with Window-level
// ones that lack `.unref()`, which some Node tooling calls. Preserve the Node
// originals and restore them right after registration.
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
const setTheme = (theme) => document.documentElement.setAttribute('data-theme', theme);
const removeTheme = () => document.documentElement.removeAttribute('data-theme');

test('isHostDarkTheme reads the data-theme attribute of the root', (t) => {
    t.after(removeTheme);
    setTheme('dark');
    assert.equal(isHostDarkTheme(), true);
    setTheme('light');
    assert.equal(isHostDarkTheme(), false);
    removeTheme();
    assert.equal(isHostDarkTheme(), false, 'no attribute is a light host');
    setTheme('Dark');
    assert.equal(isHostDarkTheme(), false, 'the value is matched as written, not case-folded');
});

test('a subscriber hears every theme change, once each', async (t) => {
    t.after(removeTheme);
    setTheme('light');
    const calls = [];
    const stop = subscribeHostTheme(() => calls.push(isHostDarkTheme()));
    await settle();
    assert.deepEqual(calls, [], 'subscribing alone notifies nobody');
    setTheme('dark');
    await settle();
    assert.deepEqual(calls, [true], 'the callback runs after the attribute is in place');
    setTheme('light');
    await settle();
    assert.deepEqual(calls, [true, false]);
    stop();
});

test('every subscriber is served by the one change', async (t) => {
    t.after(removeTheme);
    setTheme('light');
    const order = [];
    const stopA = subscribeHostTheme(() => order.push('a'));
    const stopB = subscribeHostTheme(() => order.push('b'));
    await settle();
    setTheme('dark');
    await settle();
    assert.deepEqual(order, ['a', 'b'], 'both run, in subscription order');
    stopA();
    stopB();
});

test('a same-value rewrite notifies too; subscribers compare for themselves', async (t) => {
    t.after(removeTheme);
    setTheme('dark');
    const calls = [];
    const stop = subscribeHostTheme(() => calls.push('change'));
    await settle();
    setTheme('dark');
    await settle();
    assert.deepEqual(calls, ['change'], 'rewriting the same value is still delivered');
    stop();
});

test('other attributes on the root are not watched', async (t) => {
    t.after(() => {
        document.documentElement.removeAttribute('style');
        removeTheme();
    });
    setTheme('light');
    const calls = [];
    const stop = subscribeHostTheme(() => calls.push('change'));
    await settle();
    document.documentElement.setAttribute('style', 'color-scheme: light');
    document.documentElement.setAttribute('lang', 'zh-CN');
    document.documentElement.removeAttribute('lang');
    await settle();
    assert.deepEqual(calls, [], 'style and lang writes stay silent');
    stop();
});

test('stopping ends the subscription and is safe to repeat', async (t) => {
    t.after(removeTheme);
    setTheme('light');
    const calls = [];
    const stop = subscribeHostTheme(() => calls.push('late'));
    stop();
    stop();
    setTheme('dark');
    await settle();
    assert.deepEqual(calls, [], 'a stopped subscriber hears nothing');
});

test('one subscriber stopping leaves the others served', async (t) => {
    t.after(removeTheme);
    setTheme('light');
    const calls = [];
    const stopA = subscribeHostTheme(() => calls.push('a'));
    const stopB = subscribeHostTheme(() => calls.push('b'));
    await settle();
    stopA();
    setTheme('dark');
    await settle();
    assert.deepEqual(calls, ['b'], 'only the live subscriber is called');
    stopB();
});

test('a subscriber joining after everyone left is served again', async (t) => {
    t.after(removeTheme);
    setTheme('light');
    const first = [];
    const stopFirst = subscribeHostTheme(() => first.push('first'));
    stopFirst();
    await settle();

    const second = [];
    const stopSecond = subscribeHostTheme(() => second.push('second'));
    setTheme('dark');
    await settle();
    assert.deepEqual(second, ['second'], 'the observer is back for the new subscriber');
    assert.deepEqual(first, [], 'and the old one stays silent');
    stopSecond();
});

test('the same callback subscribed twice is one subscriber', async (t) => {
    t.after(removeTheme);
    setTheme('light');
    const calls = [];
    const callback = () => calls.push('called');
    const stopFirst = subscribeHostTheme(callback);
    const stopSecond = subscribeHostTheme(callback);
    await settle();
    setTheme('dark');
    await settle();
    assert.deepEqual(calls, ['called'], 'a Set keeps the callback once');
    stopFirst();
    stopSecond();
});
