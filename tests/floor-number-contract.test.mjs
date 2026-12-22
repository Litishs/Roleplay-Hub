import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const read = path => readFile(new URL(`../${path}`, import.meta.url), 'utf8');
const stripComments = source => source.replace(/<!--[\s\S]*?-->/g, '');

// The maintainer's call (2026-12-15): every message carries its floor number,
// and it is the same count the status dock's floor chip shows, so the two can
// never disagree.
test('F1: the number under the avatar is the message index + 1, the count the dock chip shows', async () => {
    const list = stripComments(await read('src/components/chat/MessageList.vue'));
    const sheet = await read('src/components/chat/StatusDockSheet.vue');

    // one number per message: under the avatar, or on the bubble's edge in
    // immersive mode; both are index + 1 and hidden from assistive technology
    assert.ok(list.includes('<span class="msg-floor-num" aria-hidden="true">{{ index + 1 }}</span>'), 'the number sits under the avatar');
    assert.match(list, /<span v-if="settings\.immersiveMode" class="msg-floor-num msg-floor-num--immersive"\s+aria-hidden="true">\{\{ index \+ 1 \}\}<\/span>/,
        'immersive mode moves it to the text column');
    assert.equal([...list.matchAll(/class="msg-floor-num/g)].length, 2, 'no third copy of the number');

    // the dock chip counts the same way
    assert.match(sheet, /String\(floor\.value \+ 1\)\.padStart\(2, "0"\)/, 'the chip shows floor + 1');
});

test('F2: the gap towards the bubble sits on the avatar column, so the number centres on the avatar', async () => {
    const list = stripComments(await read('src/components/chat/MessageList.vue'));

    // the column carries the side margin and stacks avatar over number
    assert.match(list, /:class="\['flex flex-col items-center flex-shrink-0 select-none',\s+msg\.role === 'user' \? \(msg\.isSelf \? 'ml-1\.5' : 'mr-1\.5'\) : 'mr-1\.5',/);
    // with the margin on the avatar itself the number centred on avatar plus
    // gap and sat 3px off (first cut, measured)
    assert.equal(list.includes("'overflow-hidden shadow-sm transition-transform', msg.isSelf ? 'ml-1.5' : 'mr-1.5'"), false, 'the avatar carries no side margin');

    // 2026-12-22: the placeholder avatar renders as the letter circle (no
    // margin either); the resolved avatar binds through characterAvatarUrl.
    assert.match(list, /<div v-if="!characterAvatarUrl"\s+class="w-9 h-9 rounded-full bg-gradient-to-br from-primary-500 to-primary-600 flex items-center justify-center text-xs font-bold text-white border border-gray-200 shadow-sm transition-transform">\s+\{\{ characterInitial \}\}\s+<\/div>\s+<img v-else :src="characterAvatarUrl"\s+class="w-9 h-9 rounded-full object-cover border border-gray-200 shadow-sm transition-transform">\s+<span class="msg-floor-num"/,
        'the letter circle and the character avatar have no margin either, and the number follows them');
});

test('F3: the number reads in both themes and follows the touch-surface rules', async () => {
    const css = await read('assets/css/styles.css');

    const rule = selector => {
        const at = css.indexOf(selector + ' {');
        assert.ok(at >= 0, `${selector} has a rule`);
        return css.slice(at, css.indexOf('}', at));
    };
    const number = rule('.msg-floor-num');
    assert.match(number, /text-align: center;/, 'centred under the avatar');
    assert.match(number, /color: rgb\(var\(--text-gray-400\)\);/, 'a token colour, so no dark override is needed');
    assert.match(rule('.msg-floor-num--immersive'), /margin-top: 0;/, 'flush with the bubble edge in immersive mode');
    // a quiet marker: nothing to press, nothing that highlights on a hold
    assert.match(number, /font-variant-numeric: tabular-nums;/, 'digits do not jitter as the count grows');
    assert.doesNotMatch(await read('src/components/chat/MessageList.vue'), /msg-floor-num[^>]*>\s*<button|<button[^>]*msg-floor-num/, 'the number is not a control');
});
