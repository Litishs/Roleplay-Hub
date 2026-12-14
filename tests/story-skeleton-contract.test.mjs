// Contract locks for the story skeleton builder (steward M2).

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
    buildSkeletonBlock,
    SKELETON_WINDOW_TURNS,
    SKELETON_USER_CHARS,
    SKELETON_END_CHARS
} from '../src/modules/story-skeleton.mjs';

test('skeleton: one recap line per turn, in turn order, wrapped as a recap', () => {
    const text = buildSkeletonBlock({
        turns: [
            { turn: 31, userText: '我们明天去图书馆吧。', assistantText: '好啊。我顺便把那本书还了。正好顺路。' },
            { turn: 30, userText: '今天先休息。', assistantText: '嗯，早点睡。' }
        ]
    });
    assert.match(text, /^<story_skeleton>/);
    assert.match(text, /更早剧情的逐轮梗概/);
    const line30 = text.indexOf('第30轮');
    const line31 = text.indexOf('第31轮');
    assert.ok(line30 > 0 && line31 > line30, 'lines emitted in turn order');
    assert.ok(!/\n她：|\n我：/.test(text), 'no dialogue-role format');
});

test('skeleton: ends-user keeps the user words and the reply edges', () => {
    const reply = '第一句话要说得完整。中间垫一大段铺垫文字，中间垫一大段铺垫文字。最后一句收尾。';
    const text = buildSkeletonBlock({
        turns: [{ turn: 40, userText: '别再提下雨的事。', assistantText: reply }]
    });
    assert.match(text, /用户说过「别再提下雨的事。」/);
    assert.match(text, /回应第一句话要说得完整/);
    assert.match(text, /最后一句收尾。/);
    assert.ok(!text.includes('中间垫一大段铺垫文字，中间垫'), 'the middle is dropped');
});

test('skeleton: long inputs clip at the fixed caps', () => {
    const text = buildSkeletonBlock({
        turns: [{ turn: 5, userText: '长'.repeat(200), assistantText: '回'.repeat(200) }]
    });
    assert.ok(!text.includes('长'.repeat(SKELETON_USER_CHARS + 1)), 'user text clipped');
    assert.ok(text.length < 800, 'line stays short');
});

test('skeleton: empty or turn-less input yields an empty block', () => {
    assert.equal(buildSkeletonBlock({ turns: [] }), '');
    assert.equal(buildSkeletonBlock({}), '');
    assert.equal(buildSkeletonBlock({ turns: [{ turn: 0, userText: 'x', assistantText: 'y' }] }), '');
});

test('skeleton: the other comparison modes exist for the shape evaluation', () => {
    const turns = [{ turn: 9, userText: '问句。', assistantText: '答句一。中间。答句二。' }];
    assert.match(buildSkeletonBlock({ turns, mode: 'ends' }), /第9轮：答句一。……答句二。/);
    assert.match(buildSkeletonBlock({ turns, mode: 'full' }), /问句。｜答句一。中间。答句二。/);
});

test('contract: the assembler builds skeleton lines for covered turns in the recency window', async () => {
    const assembly = await readFile(new URL('../src/composables/send-pipeline/message-assembly.mjs', import.meta.url), 'utf8');
    assert.match(assembly, /import \{ buildSkeletonBlock[^}]*\} from '[^']*story-skeleton\.mjs'/);
    assert.match(assembly, /SKELETON_WINDOW_TURNS/);
    assert.match(assembly, /_contextSkeleton/);
});
