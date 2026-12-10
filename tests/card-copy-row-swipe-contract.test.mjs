// Card copy ("开副本") + QQ-style conversation row swipe actions (2026-12-10).
//
// - duplicateCharacter (useCardOperations) deep-clones a card onto a NEW uuid
//   and enters the copy exactly like a fresh import; chats, memory ledger and
//   story branches are all uuid-scoped, so the copy starts clean with no extra
//   cleanup — the point is to spare users re-importing the same card file.
// - ConversationList rows swipe horizontally: right swipe reveals 开副本 on
//   the left edge, left swipe reveals 编辑/删除 on the right; one row is
//   revealed at a time and the gesture coexists with the privacy-mode peek.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = (p) => readFile(new URL(`../${p}`, import.meta.url), 'utf8').then(t => t.replace(/\r\n/g, '\n'));

const [ops, app, list] = await Promise.all([
    read('src/composables/useCardOperations.mjs'),
    read('src/modules/app.mjs'),
    read('src/components/chat/ConversationList.vue')
]);

test('duplicateCharacter clones a card onto a fresh uuid and enters it like an import', () => {
    assert.match(ops, /const duplicateCharacter = async \(index\) => \{/, '副本函数存在');
    assert.match(ops, /const copy = JSON\.parse\(JSON\.stringify\(char\)\);/, '深拷贝卡定义');
    assert.match(ops, /copy\.uuid = generateUUID\(\);/, '新 uuid（聊天/记忆/分支随之全新）');
    assert.match(ops, /copy\.createdAt = Date\.now\(\);/, '新创建时间');
    assert.match(ops, /delete copy\.favoriteAt;/, '收藏戳不带入副本');
    assert.match(ops, /copy\.name = `\$\{char\.name \|\| '未命名角色'\}·副本`;/, '名字带副本标记');
    assert.match(ops, /await selectCharacter\(characters\.value\.length - 1, true\);/, '与导入一致：直接进入副本会话');
    assert.match(ops, /duplicateCharacter,\s*\n\s*beginCharacterCardPress/, 'composable 导出副本函数');
});

test('duplicateCharacter is exposed to templates through app.mjs __ctx', () => {
    assert.ok(app.includes('duplicateCharacter,'), 'useCardOperations 解构接入');
    assert.match(app, /createNewCharacter, editCharacter, saveCharacter, deleteCharacter, duplicateCharacter, selectCharacter/, '__ctx return 暴露');
});

test('conversation rows carry the swipe action buttons', () => {
    assert.match(list, /class="conversation-row-slot relative overflow-hidden rounded-xl"/, '行槽裁剪露出按钮');
    assert.ok(list.includes('conversation-row-under--start'), '右滑层（左缘）');
    assert.ok(list.includes('conversation-row-under--end'), '左滑层（右缘）');
    assert.ok(list.includes('row-action--copy'), '开副本按钮');
    assert.ok(list.includes('row-action--edit'), '编辑按钮');
    assert.ok(list.includes('row-action--delete'), '删除按钮');
    assert.match(list, /@click\.stop="rowDuplicate\(item\)"/, '副本按钮接线');
    assert.match(list, /@click\.stop="rowEdit\(item\)"/, '编辑按钮接线');
    assert.match(list, /@click\.stop="rowDelete\(item\)"/, '删除按钮接线');
    assert.match(list, /if \(typeof ctx\?\.duplicateCharacter === 'function'\) await ctx\.duplicateCharacter\(item\.index\);/, '副本走 duplicateCharacter');
    assert.ok(list.includes('ctx?.deleteCharacter?.(item.index);'), '删除复用 deleteCharacter（确认弹窗在彼处）');
    assert.match(list, /translateX\(' \+ rowOffset\(item\) \+ 'px\)/, '行位移内联驱动');
    assert.ok(list.includes('rounded-xl bg-gray-50'), '行底色实底盖住背后按钮（深色走令牌）');
});

test('swipe gesture: intent lock, single-open row, click guard', () => {
    assert.match(list, /const SWIPE_SLOP = 10;/, '意图判定阈值');
    assert.match(list, /swipeDrag\.intent = Math\.abs\(dx\) > Math\.abs\(dy\) \? 'h' : 'v';/, '横竖意图互斥（竖向让位给滚动）');
    assert.match(list, /if \(openRowKey\.value && openRowKey\.value !== rowKey\(item\)\) closeSwipeRow\(\);/, '单开：新滑动关闭旧行');
    assert.match(list, /const onListScroll = \(\) => \{ if \(openRowKey\.value\) closeSwipeRow\(\); \}/, '滚动关闭已开行');
    assert.match(list, /if \(swipeClickGuardKey\.value === rowKey\(item\)\) \{\s*swipeClickGuardKey\.value = null;\s*return;\s*\}/, '滑动后的 click 不进会话');
    assert.match(list, /if \(openRowKey\.value === rowKey\(item\)\) \{\s*closeSwipeRow\(\);\s*return;\s*\}/, '点已开行=收起');
    assert.match(list, /if \(props\.compact\) return;/, '宽屏紧凑侧列不启手势');
    assert.match(list, /SWIPE_OPEN_END \+ \(next - SWIPE_OPEN_END\) \* 0\.2/, '越界橡皮筋');
    assert.match(list, /openRowSide\.value = 'end';[\s\S]{0,140}openRowSide\.value = 'start';/, '按最终位移落位');
    // pointer handlers keep feeding the privacy peek pipeline.
    assert.match(list, /const onRowPointerDown = \(item, event\) => \{\s*startPeek\(item, event\);/, 'pointerdown 兼作长按揭收入口');
});

test('under-buttons stay hidden until a row is revealed (no bleed through translucent tints)', async () => {
    // 2026-12-10 user report: the active row's translucent tint let the
    // painted 编辑/删除 buttons bleed through a row that was never swiped.
    // The wrapper carries .is-revealed only while revealed or dragging, and
    // the under layers are visibility:hidden outside that state.
    assert.match(list, /:class="isRowRevealed\(item\) \? 'is-revealed' : ''"/, '行槽挂 is-revealed');
    assert.match(list, /const isRowRevealed = \(item\) => \{[\s\S]{0,220}openRowKey\.value === key \|\| \(swipeDrag\.active && swipeDrag\.key === key\);/, '展开或拖拽中才算露出');
    const css = await read('assets/css/styles.css');
    assert.match(css, /\.conversation-row-under \{[^}]*visibility: hidden;/, '底层默认隐藏');
    assert.match(css, /\.conversation-row-slot\.is-revealed \.conversation-row-under \{\s*visibility: visible;/, '露出时才可见');
});

test('styles carry the row-action trio with theme-safe colors', async () => {
    const css = await read('assets/css/styles.css');
    assert.match(css, /\.conversation-row \{\s*transition: transform var\(--motion-fast\) var\(--motion-standard\);/, '回弹走 motion token');
    assert.match(css, /\.conversation-row\.is-swiping \{\s*\/\* follow the finger directly[\s\S]{0,80}transition: none;/, '拖动中无过渡');
    assert.match(css, /\.row-action--copy \{ background: #2563eb; \}/, '副本=主色蓝');
    assert.match(css, /\.row-action--delete \{ background: #dc2626; \}/, '删除=语义红');
    assert.match(css, /\[data-theme='dark'\] \.row-action--edit \{\s*background: var\(--d-surface-2\);/, '中性编辑钮走深色令牌');
    assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{\s*\.conversation-row \{\s*transition-duration: 0\.01ms;/, 'reduced-motion 兜底');
});
