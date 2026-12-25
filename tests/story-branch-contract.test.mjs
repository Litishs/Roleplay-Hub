import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import * as storyBranch from '../src/modules/story-branch.mjs';
import { filterLedgerForBranch, makeDigestEntry } from '../src/modules/memory-ledger.mjs';

const [_html, app, presets, cardOps, branching, runtimeSource] = await Promise.all([
    readFile(new URL('../index.html', import.meta.url), 'utf8'),
    readFile(new URL('../src/modules/app.mjs', import.meta.url), 'utf8'),
    readFile(new URL('../src/modules/default-presets.mjs', import.meta.url), 'utf8'),
    readFile(new URL('../src/composables/useCardOperations.mjs', import.meta.url), 'utf8'),
    readFile(new URL('../src/composables/useStoryBranching.mjs', import.meta.url), 'utf8'),
    readFile(new URL('../src/composables/useUiTemplateRuntime.mjs', import.meta.url), 'utf8')
]);
    const _mainJs = await readFile(new URL("../src/main.js", import.meta.url), "utf8");

test('story-branch.js exposes branch API', () => {
    assert.equal(storyBranch.MAIN_ID, 'main');
    assert.equal(typeof storyBranch.getScopeId, 'function');
    assert.equal(typeof storyBranch.getOwnerId, 'function');
    assert.equal(typeof storyBranch.createId, 'function');
    assert.equal(typeof storyBranch.normalizeBranches, 'function');
    assert.equal(typeof storyBranch.collectSubtreeIds, 'function');
    assert.equal(typeof storyBranch.buildBranchTree, 'function');
});

test('getScopeId keeps main unscoped and scopes branch ids', () => {
    assert.equal(storyBranch.getScopeId('uuid-1', 'main'), 'uuid-1');
    assert.equal(storyBranch.getScopeId('uuid-1'), 'uuid-1');
    assert.equal(storyBranch.getScopeId('uuid-1', 'branch-9'), 'uuid-1__branch__branch-9');
    assert.equal(storyBranch.getOwnerId('uuid-1__branch__branch-9'), 'uuid-1');
    assert.equal(storyBranch.getOwnerId('uuid-1'), 'uuid-1');
    assert.equal(storyBranch.getScopeId(null, 'branch-9'), null);
});

test('normalizeBranches creates main and repairs parents', () => {
    const char = { uuid: 'uuid-1', createdAt: 100 };
    const normalized = storyBranch.normalizeBranches(char, {
        branches: [
            { id: 'b1', name: '路线 1', parentId: 'ghost' },
            { id: 'b1', name: '重复分支', parentId: 'main' }
        ]
    });
    assert.equal(normalized.length, 2);
    assert.equal(normalized[0].id, 'main');
    assert.equal(normalized[0].name, '主线');
    assert.equal(normalized[1].id, 'b1');
    assert.equal(normalized[1].name, '分支 1');
    assert.equal(normalized[1].parentId, 'main');
});

test('collectSubtreeIds cascades to children', () => {
    const branches = [
        { id: 'main', parentId: null },
        { id: 'b1', parentId: 'main' },
        { id: 'b2', parentId: 'b1' },
        { id: 'b3', parentId: 'main' }
    ];
    assert.deepEqual(storyBranch.collectSubtreeIds(branches, 'b1').sort(), ['b1', 'b2']);
    assert.deepEqual(storyBranch.collectSubtreeIds(branches, 'main').sort(), ['b1', 'b2', 'b3', 'main']);
});

test('buildBranchTree lays out nodes and links', () => {
    const branches = [
        { id: 'main', name: '主线', parentId: null, createdAt: 1, floorCount: 2, wordCount: 100 },
        { id: 'b1', name: '分支 1', parentId: 'main', createdAt: 2, floorCount: 3, wordCount: 200 }
    ];
    const tree = storyBranch.buildBranchTree(branches, 'main', 'main');
    assert.equal(tree.nodes.length, 2);
    assert.equal(tree.links.length, 1);
    assert.equal(tree.links[0].id, 'main-b1');
    assert.ok(tree.width >= 360);
    assert.ok(tree.height >= 170);
    assert.equal(tree.nodes.find(node => node.id === 'main').isActive, true);
    assert.equal(tree.nodes.find(node => node.id === 'b1').isSelected, false);
});


test('app.js wires branch state and actions into setup return', () => {
    assert.ok(app.includes('const RPHStoryBranch = {'));
    assert.ok(app.includes('const storyBranches = ref([])'));
    assert.ok(app.includes('const activeStoryBranchId = ref(\'main\')'));
    // 2026-08-29 (Phase 3.0): createStoryBranch moved to useStoryBranching.mjs
    assert.ok(branching.includes('const createStoryBranch = async'));
    assert.ok(app.includes('const switchStoryBranch = async'));
    assert.ok(app.includes('const openStoryBranchModal = ()'));
    assert.ok(app.includes('const deleteSelectedStoryBranch = ()'));
    assert.ok(app.includes('storyBranches, activeStoryBranchId, currentStoryBranch, storyRouteMap,'));
});

test('useStoryBranching owns createStoryBranch with rollback and guards', () => {
    assert.ok(branching.includes('export function useStoryBranching(deps)'), 'deps-injecting factory export');
    // fork + rollback behavior markers stay intact
    assert.ok(branching.includes('目标消息已发生变化，请重试'), 'fork validation kept');
    assert.ok(branching.includes('已创建并进入'), 'success toast kept');
    assert.ok(branching.includes('创建分支失败：'), 'failure toast kept');
    assert.ok(branching.includes('storyBranches.value = storyBranches.value.filter(branch => branch.id !== createdBranch.branchId);'), 'rollback kept');
    // guards reached through setter bridges, never rebound locally
    assert.ok(branching.includes('setApplyingCharacterScopedData(true);'), 'apply guard set through bridge');
    // v6 L3: memories_* is no longer copied or guarded (ledger covers ⊆ survivors).
    assert.ok(!branching.includes('setMemoriesLoaded'), 'vector memories guard removed');
    assert.ok(!branching.includes("getScopedStoredValue('memories'"), 'vector memories not copied to branches');
    // fact-layer guard resets removed with the fact layer (2026-09-06 audit)
    assert.ok(!branching.includes('setFactLoadedCharacterId') && !branching.includes('memoryFacts'), 'fact reset removed');
    // P2-A: the rollback's scope wipe goes through the scoped-keys registry
    // helper (single-scope subtree delete; the six families are covered
    // there — the fragment channel retired with P2-C).
    assert.ok(branching.includes('deleteBranchSubtreeData(scopedKeysStorage, [createdBranch.branchScopeId])'), 'rollback wipe via registry helper');
    assert.ok(!branching.includes("deleteScopedStoredValue('chat'"), 'no hand-copied family list in the rollback');
    assert.ok(branching.includes('setMemorySummaries(previousState.summaries);'));
    assert.ok(branching.includes('setMemoryProfile(previousState.profile);'));
    assert.ok(!/_(isApplyingCharacterScopedData|memoriesLoaded|classicMemoriesLoaded)\b/.test(branching.replace(/^\/\/.*$/gm, '')), 'no direct guard access in code');
    assert.ok(!branching.includes('\ndb ?'), 'no direct db binding access');
    assert.ok(branching.includes('return { createStoryBranch };'));
});

test('app.js scopes chat and memory persistence by branch', () => {
    assert.ok(app.includes('const getCurrentChatStorageScopeId = ()'));
    assert.ok(app.includes('const characterId = getCurrentChatStorageScopeId();'));
    assert.ok(app.includes('loadStoredChatHistory = async (char, fallbackIndex = null, storyScopeId = getCurrentStoryBranchScopeId()'));
    // C8 moved the template runtime key into useUiTemplateRuntime.
    assert.ok(runtimeSource.includes('const getUiTemplateRuntimeKey = (char = currentCharacter.value)'));
    assert.ok(runtimeSource.includes('return getStoryBranchScopeId(char.uuid, activeStoryBranchId.value);'));
    assert.ok(app.includes('setScopedStoredValue(\'branches\', char.uuid'));
    // fact fragment persistence removed with the fact layer (2026-09-06 audit);
    // db.applyFragments must not reappear without its schema module.
    assert.ok(!app.includes('db.applyFragments'), 'fact fragment persistence stays removed');
});

test('app.js falls back to in-memory history when fork target is missing from storage', () => {
    // 2026-08-29 (Phase 3.0): createStoryBranch moved to useStoryBranching.mjs
    assert.ok(branching.includes('const memorySourceIndex = forkMessageId'), '分支创建须尝试内存回退定位目标消息');
    assert.ok(branching.includes("branchChat = chatHistory.value.map(message => serializeChatMessage(message, 'final'))"), '内存回退须序列化消息后再写入分支');
});

test('mid-history forks rebuild derived memory layers from the branch timeline', () => {
    // Summary/profile records hold final-state text (not per-batch snapshots),
    // so trimming the batch list alone would keep the parent's post-fork events.
    assert.ok(branching.includes('const parentTurnCount = buildConversationTurnSnapshot('), 'fork must measure the parent timeline before slicing');
    assert.ok(branching.includes('if (forkTurn < parentTurnCount) {'), 'mid-history forks must be detected');
    assert.ok(branching.includes("branchSummaries = { long: '', short: '', batches: [], updatedAt: now };"), 'summary text and batch list reset together');
    assert.ok(branching.includes('branchProfile = null;'), 'profile reset for a mid-history fork');
    assert.ok(branching.includes('setMemorySummaries(branchSummaries ? cloneForStorage(branchSummaries) : null);'), 'in-memory summary ref must not alias the parent branch');
    assert.ok(branching.includes('setMemoryProfile(branchProfile ? cloneForStorage(branchProfile) : null);'), 'in-memory profile ref must not alias the parent branch');
    assert.ok(app.includes('setMemorySummaries,') && app.includes('setMemoryProfile,'), 'setter bridges wired into useStoryBranching');
    assert.ok(app.includes('abortClassicBatchExtraction();\n            abortRollingSummary();'), 'leaving a branch aborts the rolling summary chain');
});

test('app.js keeps branch scope ids in the outer function scope (no try-block leakage)', () => {
    // 2026-08-29 (Phase 2.2): selectCharacter moved to useCardOperations; the
    // startup restore path (restoreScopeId) stays in app.mjs
    assert.ok(app.includes('let restoreScopeId = null;'), '恢复路径的作用域 id 必须在 try 外声明');
    assert.ok(app.includes("await loadCharacterMemories(restoreScopeId, ' on restore');"), '恢复路径应在 try 外使用 restoreScopeId');
    assert.ok(cardOps.includes('let initialBranchScopeId = null;'), '角色切换的作用域 id 必须在 try 外声明');
    // 2026-12-03 smoothness batch: 角色切换不再 await 记忆装载（其原生读串在
    // 点击→滑入死区内）；装载移到视图切换之后 fire-and-forget，靠
    // loadCharacterMemories 头部的同步清旧保证装载窗口内不串活。
    assert.ok(cardOps.includes('loadCharacterMemories(initialBranchScopeId).catch('), '角色切换在视图切换后触发记忆装载（不阻塞入场）');
    assert.ok(app.includes('memorySummaries.value = null;\n            memoryProfile.value = null;\n            memoryLedger.value = null;\n            classicMemories.value = [];'), 'loadCharacterMemories 头部同步清旧记忆（防装载窗口串活）');
});

test('default-presets.js seeds 时间戳 preset', () => {
    assert.ok(presets.includes('name: "时间戳"'));
    assert.ok(presets.includes('role: "system"'));
    assert.ok(presets.includes('<timestamp_rule>'));
    assert.ok(presets.includes('正文第一行必须单独输出当前剧情时间戳'));
});


test('src/main.js imports story-branch.js', () => {
    assert.ok(app.includes('./story-branch.mjs'));
});

test('useStoryBranching receives flushCurrentBranchState as a dep', () => {
    // runtime regression caught by desktop smoke: a missing dep surfaced only as
    // "创建分支失败：flushCurrentBranchState is not defined" at call time
    assert.ok(branching.includes('        flushCurrentBranchState,'), 'composable destructures flushCurrentBranchState');
    assert.ok(branching.includes('if (!await flushCurrentBranchState()) return;'), 'call site kept');
    const wiring = app.slice(app.indexOf('const { createStoryBranch } = useStoryBranching({'));
    const wiringEnd = wiring.indexOf('});');
    assert.ok(wiring.slice(0, wiringEnd).includes('flushCurrentBranchState,'), 'app.mjs passes flushCurrentBranchState');
});

test('v6 L2: branch memory is a covers ⊆ survivors filter (zero API)', () => {
    assert.ok(branching.includes("getScopedStoredValue('memory_ledger', parentScopeId)"));
    // The child ledger keeps only entries whose consumed messages survived.
    assert.ok(branching.includes("const survivorIds = new Set(branchChat.map(message => message?.id).filter(Boolean));"));
    assert.ok(branching.includes('filterLedgerForBranch(branchLedger, survivorIds)'));
    // The child projection is folded from the filtered ledger, not copied.
    assert.ok(branching.includes('buildMemorySummariesProjection(branchLedger, branchChat)'));
    assert.ok(app.includes('buildMemorySummariesProjection: (ledger, chatMessages) => {'));
    // Zero API calls on branch creation: inheritance is pure filtering.
    assert.ok(!branching.includes('fetch('), 'branch creation never calls the model');
    // Legacy fallback: data without covers rebuilds from the child chat.
    assert.ok(branching.includes("branchSummaries = { long: '', short: '', batches: [], updatedAt: now };"));
    // In-memory state and rollback follow the same pattern as summaries.
    assert.ok(branching.includes('setMemoryLedger(branchLedger ? cloneForStorage(branchLedger) : null);'));
    assert.ok(branching.includes('setMemoryLedger(previousState.ledger);'));
    // P2-A: the rollback wipe (including the ledger key) rides the registry
    // helper — coverage asserted in tests/scoped-keys-registry.test.mjs.
    assert.ok(branching.includes('deleteBranchSubtreeData(scopedKeysStorage, [createdBranch.branchScopeId])'));
    assert.ok(app.includes('memoryLedger,') && app.includes('setMemoryLedger,'), 'ledger refs bridged into useStoryBranching');
    // Ledger loaders wired at both scope entry points.
    assert.ok(app.includes('await loadMemoryLedger(characterId);'));
    assert.ok(app.includes('await loadMemoryLedger(targetScopeId);'));
});

test('v6 L2: forks of forks filter recursively (no post-fork leakage)', () => {
    const ledger = {
        version: 1,
        hashVersion: 1,
        updatedAt: 0,
        entries: [
            makeDigestEntry({ id: 'early', covers: [{ id: 'm1', h: 'h1' }], text: '早期' }),
            makeDigestEntry({ id: 'mid', covers: [{ id: 'm1', h: 'h1' }, { id: 'm3', h: 'h3' }], text: '中段' }),
            makeDigestEntry({ id: 'late', covers: [{ id: 'm5', h: 'h5' }], text: '后段' }),
            makeDigestEntry({ id: 'pin', covers: [], text: '置顶' })
        ]
    };
    // Fork after m1..m3 → mid/late dropped, pin follows.
    const child = filterLedgerForBranch(ledger, new Set(['m1', 'm2', 'm3']));
    assert.deepEqual(child.entries.map(entry => entry.id).sort(), ['early', 'mid', 'pin']);
    // Fork the fork after m1..m2 → only entries fully inside the new tail.
    const grandchild = filterLedgerForBranch(child, new Set(['m1', 'm2']));
    assert.deepEqual(grandchild.entries.map(entry => entry.id).sort(), ['early', 'pin']);
});

test('v6: branch deletion clears the memory ledger', () => {
    const cleanupStart = app.indexOf("const scopeIds = deleteIds.map(branchId => getStoryBranchScopeId(char.uuid, branchId));");
    assert.ok(cleanupStart > 0, 'branch deletion cleanup block found');
    const cleanupBlock = app.slice(cleanupStart, cleanupStart + 400);
    // P2-A: the whole wipe goes through deleteBranchSubtreeData; the ledger
    // family is covered by the registry contract.
    assert.ok(cleanupBlock.includes('deleteBranchSubtreeData(scopedKeysStorage, scopeIds)'), 'branch deletion wipes scopes via the registry helper');
});
