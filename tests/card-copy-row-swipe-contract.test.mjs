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
    assert.match(list, /class="conversation-row-slot relative overflow-hidden"/, '行槽裁剪露出按钮（矩形，2026-12-10 用户裁决去圆角）');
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
    // 2026-12-10 用户裁决：按钮要随动作滑入（挂在行缘跟手 1:1），不是盖子揭开
    //（按钮钉死在槽边等行滑走）。滑动位移挂在 .conversation-row-slide 上，
    // 垫层挂在行的后缘（start=行左缘外 / end=行右缘外）。
    assert.match(list, /class="conversation-row-slide"\s+:class="isRowSwiping\(item\) \? 'is-swiping' : ''"/, '滑动层承接位移与 is-swiping');
    assert.match(list, /<div class="conversation-row-slide"/, '滑入结构');
    assert.match(list, /translateX\(' \+ rowOffset\(item\) \+ 'px\)/, '行位移内联驱动（挂在滑动层）');
    assert.ok(list.includes('transition-colors bg-gray-50'), '行底色实底（深色走令牌）');
    // 行不带圆角：滑开时行缘与按钮方对方无缝拼接；圆角由槽的 rounded-xl+
    // overflow-hidden 裁剪提供（带圆角会在接缝露槽底缺角，2026-12-10 用户截图）
    const rowClassMatch = list.match(/'conversation-row w-full flex items-center text-left transition-colors bg-gray-50'/);
    assert.ok(rowClassMatch, '行类串不携带圆角');
    assert.equal((list.match(/conversation-row w-full flex items-center text-left transition-colors rounded-xl/g) || []).length, 0, '行类串无 rounded-xl 残留');
});

test('swipe gesture: intent lock, single-open row, click guard', () => {
    assert.match(list, /const SWIPE_SLOP = 10;/, '意图判定阈值');
    assert.match(list, /swipeDrag\.intent = Math\.abs\(dx\) > Math\.abs\(dy\) \* 0\.9 \? 'h' : 'v';/, '横竖意图互斥+斜度容忍（竖向让位给滚动）');
    assert.match(list, /if \(openRowKey\.value && openRowKey\.value !== rowKey\(item\)\) closeSwipeRow\(\);/, '单开：新滑动关闭旧行');
    assert.match(list, /const onListScroll = \(\) => \{ if \(openRowKey\.value\) closeSwipeRow\(\); \}/, '滚动关闭已开行');
    assert.match(list, /if \(swipeClickGuardKey\.value === rowKey\(item\)\) \{\s*swipeClickGuardKey\.value = null;\s*return;\s*\}/, '滑动后的 click 不进会话');
    assert.match(list, /if \(openRowKey\.value === rowKey\(item\)\) \{\s*closeSwipeRow\(\);\s*return;\s*\}/, '点已开行=收起');
    // 2026-12-28: the compact wide-screen side column (the one gesture-free
    // surface) is gone — the list renders only as home, so the guard that
    // disabled gestures there must stay removed too.
    assert.doesNotMatch(list, /props\.compact/, '紧凑侧列已删，手势守卫一并退役');
    assert.match(list, /SWIPE_OPEN_END \+ \(next - SWIPE_OPEN_END\) \* 0\.2/, '越界橡皮筋');
    assert.match(list, /openRowSide\.value = 'end';[\s\S]{0,140}openRowSide\.value = 'start';/, '按最终位移落位');
    // 2026-12-10 真机报告「拖一下就复原」：横向拖动被原生滚动抢走并
    // pointercancel。修复 = 行 touch-action: pan-y（横向必然送达 JS）+
    // 意图锁定后非被动 touchmove preventDefault（拖动中禁列表滚动打断）。
    assert.ok(list.includes('@touchmove="onRowTouchMove"'), '行挂 touchmove 守卫');
    assert.match(list, /const onRowTouchMove = \(event\) => \{\s*if \(swipeDrag\.active && swipeDrag\.intent === 'h'\) event\.preventDefault\(\);/, '拖动中抑制原生滚动');
    // pointer handlers keep feeding the privacy peek pipeline.
    assert.match(list, /const onRowPointerDown = \(item, event\) => \{\s*startPeek\(item, event\);/, 'pointerdown 兼作长按揭收入口');
});

test('actions ride the row edges so they slide in (and clip away when closed)', async () => {
    // 2026-12-10 两轮裁决：①按钮不许被半透明行底透出（曾改 visibility 门控）；
    // ②按钮要「随动作滑入」而非「盖子揭开」→ 挂到行缘跟手平移。结构性闭合：
    // 关闭态按钮整体在行框之外、被槽的 overflow-hidden 裁掉，不需要任何
    // visibility 开关，半透明 tint 也无从透出。
    const css = await read('assets/css/styles.css');
    assert.match(css, /\.conversation-row-under--start \{ right: 100%; \}/, '开副本挂在行左缘外');
    assert.match(css, /\.conversation-row-under--end \{ left: 100%; \}/, '编辑/删除挂在行右缘外');
    // 每条锚定规则必须唯一：重复规则曾把开副本容器叠压成 0 宽（按钮溢出、文字竖排）
    assert.equal((css.match(/\.conversation-row-under--start \{/g) || []).length, 1, 'start 锚定规则唯一');
    assert.equal((css.match(/\.conversation-row-under--end \{/g) || []).length, 1, 'end 锚定规则唯一');
    assert.match(css, /\.conversation-row-slide \{\s*position: relative;\s*\/\* Release snap rides the spring token[^*]*\*\/\s*transition: transform 0\.32s var\(--motion-spring\);/, '回弹走弹簧 token（收合过冲回弹，2026-12-29）');
    assert.match(css, /\.conversation-row-slide\.is-swiping \{\s*\/\* follow the finger directly[\s\S]{0,80}transition: none;/, '拖动中无过渡');
    assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{\s*\.conversation-row-slide \{\s*transition-duration: 0\.01ms;/, 'reduced-motion 兜底');
    assert.ok(!list.includes('isRowRevealed'), '旧 visibility 门控已退役（结构性闭合取代）');
    assert.doesNotMatch(css, /\.conversation-row-under \{[^}]*visibility/, '垫层不再用 visibility 门控');
});

test('styles carry the row-action trio with theme-safe colors', async () => {
    const css = await read('assets/css/styles.css');
    assert.match(css, /\.row-action--copy \{ background: #2563eb; \}/, '副本=主色蓝');
    assert.match(css, /\.conversation-row \{\s*\/\* pan-y: the browser may only take VERTICAL pans[\s\S]{0,300}touch-action: pan-y;/, '横向手势送达保障（防滚动抢夺）');
    assert.match(css, /\.row-action--delete \{ background: #dc2626; \}/, '删除=语义红');
    assert.match(css, /\[data-theme='dark'\] \.row-action--edit \{\s*background: var\(--d-surface-2\);/, '中性编辑钮走深色令牌');
});
