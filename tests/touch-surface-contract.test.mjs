// Touch-surface governance contract (2026-12-11 plan).
//
// Mobile WebViews keep whichever :hover state a tap lands on (no mouse-leave
// ever follows), so component hover styling must be gated behind
// `(hover: hover) and (pointer: fine)` — the one repo-wide media query, as
// used by the secret-input precedent and (from batch 2) the Tailwind switch.
//
// T1 walks the CSS with a real brace-depth parser (media-block chains
// included — line regexes miss nested rules, the standing audit lesson) and
// asserts every :hover rule is gated or explicitly whitelisted.
// T2 pins the global selection lock: a body-level user-select none + the
// whitelist restore block (plus the .selectable-text marker placements on
// the adjudicated read-only copy surfaces).
// T3 pins the Tailwind hoverOnlyWhenSupported switch: the official gate for
// every generated hover:* utility (assets/generated/ is not tracked, so the
// contract asserts the configs that produce it).
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), 'utf8');
const HOVER_MEDIA = '(hover: hover) and (pointer: fine)';

// Scan face since batch 2 (novel/index.html inline hover rules are gated;
// its template-level md:hover:* utilities are covered by the T3 Tailwind
// switch instead). HTML files contribute their <style> blocks only.
const CSS_SURFACES = ['assets/css/styles.css', 'assets/css/tokens.css'];
const HTML_SURFACES = ['index.html', 'character/index.html', 'novel/index.html'];

const styleBlocks = (html) =>
    [...html.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/gi)].map((m) => m[1]).join('\n');

// Walk CSS text into a flat rule list, tracking the enclosing @media chain
// per rule (and capturing each rule's declaration body). Comments are
// stripped first; quotes never contain braces in this codebase (the balance
// check below fails loudly if that ever changes).
const collectRules = (css) => {
    const withoutComments = css.replace(/\/\*[\s\S]*?\*\//g, ' ');
    const rules = [];
    const stack = []; // every open block; @media entries feed the chain
    let buffer = '';
    for (const ch of withoutComments) {
        if (ch === '{') {
            const prelude = buffer.trim().replace(/\s+/g, ' ');
            buffer = '';
            if (prelude.startsWith('@media')) {
                stack.push({ kind: 'media', prelude });
            } else if (prelude.startsWith('@')) {
                stack.push({ kind: 'at', prelude });
            } else if (prelude) {
                const rule = {
                    selector: prelude,
                    media: stack.filter((e) => e.kind === 'media').map((e) => e.prelude),
                    body: '',
                };
                rules.push(rule);
                stack.push({ kind: 'rule', rule });
            } else {
                stack.push({ kind: 'anonymous' });
            }
        } else if (ch === '}') {
            const closed = stack.pop();
            if (closed && closed.kind === 'rule') closed.rule.body = buffer.trim();
            buffer = '';
        } else {
            buffer += ch;
        }
    }
    assert.equal(stack.length, 0, 'unbalanced braces while parsing CSS');
    return rules;
};

const isHoverRule = (rule) => /:hover(?![\w-])/.test(rule.selector);
const isHoverGated = (rule) =>
    rule.media.some((m) => m.replace(/^@media\s+/, '') === HOVER_MEDIA);

// Permanent exemptions (audit class C — no mobile symptom, by design).
const PERMANENT_WHITELIST = [
    {
        test: (selector) => selector.includes('::-webkit-scrollbar'),
        reason: 'scrollbar thumbs are desktop semantics; touch platforms draw their own',
    },
    {
        test: (selector) => selector.includes('.chat-input-scrollbar'),
        reason: 'hover mirrors the :focus state and the dock focuses on tap, so a stuck hover is invisible',
    },
    {
        test: (selector) => selector.includes('.conversation-row.is-active'),
        reason: 'the is-active :hover member mirrors the active tint exactly (audit class C — a stuck hover is invisible by construction)',
    },
];

// The audit B-face (classes B1-B4 plus the markdown link errata) was gated
// by fix/touch-surface-batch-2 — the transitional family is gone for good:
// new hover rules get gated, not whitelisted. The conversation-row family's
// transitional entry left with the card-copy merge closeout (its own hover
// gating landed in the compound query; the is-active mirror went permanent
// above) — TRANSITIONAL_WHITELIST is now empty and must stay that way.

// Transitional exemptions — every entry names the change that removes it.
const TRANSITIONAL_WHITELIST = [];

test('T1: every :hover rule sits inside the hover-capable media query or an explicit whitelist', async () => {
    let checked = 0;
    for (const surface of [...CSS_SURFACES, ...HTML_SURFACES]) {
        const source = await read(surface);
        const css = surface.endsWith('.html') ? styleBlocks(source) : source;
        const rules = collectRules(css);
        if (surface === 'assets/css/styles.css') {
            assert.ok(rules.length > 800, `styles.css parse looks broken (${rules.length} rules)`);
        }
        for (const rule of rules) {
            if (!isHoverRule(rule)) continue;
            checked += 1;
            if (isHoverGated(rule)) continue;
            const allow = [...PERMANENT_WHITELIST, ...TRANSITIONAL_WHITELIST]
                .find((entry) => entry.test(rule.selector));
            assert.ok(
                allow,
                `${surface}: ungated :hover rule "${rule.selector}" — wrap it in ` +
                `@media ${HOVER_MEDIA} (desktop behavior is unchanged by construction) ` +
                `or add a reasoned whitelist entry`
            );
        }
    }
    // Healthy-scan floor: the walker must keep seeing the whole governance face.
    assert.ok(checked >= 60, `walker saw only ${checked} hover rules — parser or scan face regressed`);
});

test('T2: a body-level rule locks text selection and the whitelist block restores it', async () => {
    const css = await read('assets/css/styles.css');
    const rules = collectRules(css);

    const bodyLock = rules.find((rule) => rule.selector === 'body'
        && rule.body.includes('user-select: none'));
    assert.ok(bodyLock, 'a plain body rule must carry user-select: none (the global chrome lock)');
    assert.ok(bodyLock.body.includes('-webkit-user-select: none'), 'the body lock needs its -webkit twin');
    assert.ok(bodyLock.body.includes('-webkit-touch-callout: none'),
        'the body lock needs -webkit-touch-callout: none (no-op on Android, effective on iOS WebKit)');

    const WHITELIST_MEMBERS = ['textarea', 'input', '[contenteditable]', '.markdown-body', '.selectable-text'];
    const restore = rules.find((rule) =>
        WHITELIST_MEMBERS.every((member) => rule.selector.includes(member))
        && rule.body.includes('user-select: text'));
    assert.ok(restore,
        'a whitelist restore block must cover textarea/input/[contenteditable]/.markdown-body/.selectable-text with user-select: text');
    assert.ok(restore.body.includes('-webkit-user-select: text'), 'the restore block needs its -webkit twin');
    assert.ok(restore.body.includes('-webkit-touch-callout: default'), 'the restore block needs -webkit-touch-callout: default');

    // The pre-existing local guards stay put (redundant under the body rule,
    // but they keep working if the global lock ever regresses).
    const legacyGuards = [
        ['.embedded-back-ball', 'user-select: none'],
        ['.chat-input-box', 'user-select: text'],
        ['.conversation-row.is-redacted', 'user-select: none'],
        ['.conversation-list.is-private .conversation-row', 'user-select: none'],
        ['.message-action-swipe-counter', 'user-select: none'],
        ['.cot-header', 'user-select: none'],
        ['.story-route-map-scroll', 'user-select: none'],
        // 2026-12-26: the provider rows long-press into a menu, like the chips did.
        ['.mp-list', 'user-select: none'],
    ];
    for (const [selector, expected] of legacyGuards) {
        const hit = rules.find((rule) => rule.selector.includes(selector)
            && rule.body.includes(expected));
        assert.ok(hit, `guard regression: a "${selector}" rule carrying "${expected}" must stay`);
    }
});

test('T3: the Tailwind hoverOnlyWhenSupported switch is on in all three configs', async () => {
    const configs = [
        'tailwind.main.config.cjs',
        'tailwind.character.config.cjs',
        'tailwind.novel.config.cjs',
    ];
    for (const config of configs) {
        const source = await read(config);
        assert.ok(source.includes('hoverOnlyWhenSupported: true'),
            `${config} must set future.hoverOnlyWhenSupported: true — it is the official ` +
            `gate wrapping every generated hover:* utility in ${HOVER_MEDIA} (the audit A4 ` +
            `decision); turning it off re-opens touch hover sticking for ~270 utility spots`);
    }
});

test('T2: the .selectable-text marker sits on the adjudicated read-only copy surfaces', async () => {
    const markerFloors = [
        ['src/components/views/MemoryPanel.vue', 9],
        ['src/components/views/AboutPanel.vue', 3],
        ['src/components/common/ModalDialog.vue', 1],
        ['src/components/chat/MessageList.vue', 2],
    ];
    for (const [file, floor] of markerFloors) {
        const source = await read(file);
        const count = (source.match(/selectable-text/g) || []).length;
        assert.ok(count >= floor,
            `${file} should carry the .selectable-text marker on at least ${floor} node(s), found ${count}`);
    }
});
