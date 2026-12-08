import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';

const loadPersistence = async () => {
  const context = vm.createContext({ window: {} });
  const source = await readFile(new URL('../src/modules/chat-persistence.mjs', import.meta.url), 'utf8');
  const cleanSource = source.replace(/^export\s*\{([^}]*)\};\s*$/m, (_, exports) => {
    return exports.split(',').map(s => { const n = s.trim(); return 'window.' + n + ' = ' + n + ';\nglobalThis.' + n + ' = ' + n + ';'; }).join('\n');
  }).replace(/^export default\s+(\S+);\s*$/m, (_, name) => { return 'window.' + name + ' = ' + name + ';\nglobalThis.' + name + ' = ' + name + ';'; });
  vm.runInContext(cleanSource, context);
  return context.window.RPHChatPersistence;
};

const serialize = message => JSON.parse(JSON.stringify(message));

test('deleting a middle message updates shifted row positions', async () => {
  const persistence = await loadPersistence();
  const original = [
    { id: 'a', content: 'A' },
    { id: 'b', content: 'B' },
    { id: 'c', content: 'C' }
  ];
  const baseline = persistence.createBaseline(original, serialize);
  const next = [original[0], original[2], { id: 'd', content: 'D' }];
  const changes = persistence.createChanges(next, baseline, serialize);

  assert.deepEqual([...changes.deletes], ['b']);
  assert.deepEqual(
    Array.from(changes.upserts, item => [item.message.id, item.position]),
    [['c', 1], ['d', 2]]
  );
});

test('editing one message updates only that row', async () => {
  const persistence = await loadPersistence();
  const original = [{ id: 'a', content: 'A' }, { id: 'b', content: 'B' }];
  const baseline = persistence.createBaseline(original, serialize);
  const changes = persistence.createChanges(
    [{ id: 'a', content: 'A' }, { id: 'b', content: 'edited' }],
    baseline,
    serialize
  );

  assert.deepEqual([...changes.deletes], []);
  assert.equal(changes.upserts.length, 1);
  assert.equal(changes.upserts[0].message.id, 'b');
});

test('unchanged chats generate no database writes', async () => {
  const persistence = await loadPersistence();
  const messages = [{ id: 'a', content: 'A', storageStatus: 'final' }];
  const baseline = persistence.createBaseline(messages, serialize);
  const changes = persistence.createChanges(messages, baseline, serialize);
  assert.equal(changes.upserts.length, 0);
  assert.equal(changes.deletes.length, 0);
});

test('draft recovery marks interrupted output final without duplicating its marker', async () => {
  const persistence = await loadPersistence();
  const marker = '*-- App interrupted generation --*';
  const draft = { id: 'draft', content: 'partial output  ', storageStatus: 'draft' };

  assert.equal(persistence.recoverInterruptedDraft(draft, marker), true);
  assert.equal(draft.storageStatus, 'final');
  assert.equal(draft.content, `partial output\n\n${marker}`);
  assert.equal(persistence.recoverInterruptedDraft(draft, marker), false);
  assert.equal(draft.content.match(/App interrupted/g).length, 1);
});

// ---- Data-safety P1 (plan §5.1/§5.2): diff-baseline correctness -----------------------
//
// The 12-07 incident class: every "enter another scope" path must leave the
// baseline mirroring the DB of the NEW scope, otherwise the next save derives
// empty deletes and deletions silently become upsert-only.

const appSource = await readFile(new URL('../src/modules/app.mjs', import.meta.url), 'utf8');
const branchingSource = await readFile(new URL('../src/composables/useStoryBranching.mjs', import.meta.url), 'utf8');
const cardOpsSource = await readFile(new URL('../src/composables/useCardOperations.mjs', import.meta.url), 'utf8');
const dataIOSource = await readFile(new URL('../src/composables/useDataIO.mjs', import.meta.url), 'utf8');

const sectionOf = (source, start, end) => {
  const from = source.indexOf(start);
  assert.ok(from >= 0, `${start} exists`);
  const to = source.indexOf(end, from);
  assert.ok(to > from, `${end} bounds the section`);
  return source.slice(from, to);
};

test('switchStoryBranch loads through loadStoredChatHistory (baseline reset inside)', () => {
  const body = sectionOf(appSource, 'const switchStoryBranch', 'const openStoryBranchNameEditor');
  assert.match(body, /chatHistory\.value = await loadStoredChatHistory\(char, null, targetScopeId\)/,
    'the branch switch reuses the loader that owns the baseline reset');
  assert.doesNotMatch(body, /prepareLoadedChatHistoryForDisplay\(savedChat\)/,
    'the bare inline assign (no baseline reset) is gone');
  // classic_memories stays loaded in the outer function
  assert.match(body, /getScopedStoredValue\('classic_memories', targetScopeId\)/);
});

test('createStoryBranch re-anchors the baseline to the fresh branch scope', () => {
  const body = sectionOf(branchingSource, 'const createStoryBranch', 'return { createStoryBranch }');
  const assign = body.indexOf('chatHistory.value = branchChat.length');
  const reset = body.indexOf('resetPersistedChatBaseline(branchScopeId, chatHistory.value)');
  assert.ok(assign >= 0, 'the display assign still happens');
  assert.ok(reset > assign, 'the baseline reset follows the assignment');
  assert.match(body, /replaceChat|setScopedStoredValue\('chat', branchScopeId/, 'branch content is written via the chat channel');
});

test('createStoryBranch rollback drains the queue and re-anchors the previous scope', () => {
  const body = sectionOf(branchingSource, '} catch (error) {', 'return { createStoryBranch }');
  const restore = body.indexOf('chatHistory.value = previousState.chatHistory');
  const flush = body.indexOf('await flushPendingChatHistorySave()');
  const reset = body.indexOf('resetPersistedChatBaseline(getStoryBranchScopeId(char.uuid, previousState.activeId), chatHistory.value)');
  assert.ok(restore >= 0 && flush > restore && reset > flush,
    'rollback order: restore memory -> flush -> baseline reset');
});

test('deleting the open character nulls the diff baseline', () => {
  const single = sectionOf(cardOpsSource, 'const deleteCharacter = ', 'const toggleCharacterFavorite');
  assert.match(single, /resetPersistedChatBaseline\(null, \[\]\)/,
    'the single-delete path empties the baseline');
  const batch = sectionOf(cardOpsSource, 'const batchDeleteCharacters = ', 'const beginCharacterCardPress');
  assert.match(batch, /resetPersistedChatBaseline\(null, \[\]\)/,
    'the batch-delete path empties the baseline too');
});

test('the post-save adoption predicate matches the storage scope, not the uuid', () => {
  const body = sectionOf(appSource, 'const saveChatHistoryNow', 'const scheduleChatHistorySave');
  assert.match(body, /getCurrentChatStorageScopeId\(\) === String\(characterId\)/,
    'branch scopes adopt the baseline like main scopes');
  assert.doesNotMatch(body, /currentCharacter\.value\?\.uuid === characterId/,
    'the old uuid-only predicate is gone');
});

test('chat import overwrite keeps the authoritative chat-channel write', () => {
  const body = sectionOf(dataIOSource, "apply: async (mode) => {", 'showToast(');
  assert.match(body, /setScopedStoredValue\('chat',/, 'the overwrite lands via replaceChat');
  assert.match(body, /chatHistory\.value = \[\.\.\.importedChat\]/,
    'the overwrite still swaps the in-memory chat wholesale');
  assert.doesNotMatch(body, /resetPersistedChatBaseline/,
    'import relies on the authoritative write; the baseline refreshes via adoption');
});

test('overwrite-import diff derives deletes for every replaced message (pure semantics)', async () => {
  const persistence = await loadPersistence();
  const stored = [
    { id: 'old-1', content: 'A' },
    { id: 'old-2', content: 'B' },
    { id: 'old-3', content: 'C' }
  ];
  const baseline = persistence.createBaseline(stored, serialize);
  const imported = [
    { id: 'new-1', content: 'X' },
    { id: 'new-2', content: 'Y' }
  ];
  const changes = persistence.createChanges(imported, baseline, serialize);
  assert.deepEqual([...changes.deletes].sort(), ['old-1', 'old-2', 'old-3'],
    'a wholesale import must delete every row it replaced');
  assert.deepEqual(
    Array.from(changes.upserts, item => item.message.id).sort(),
    ['new-1', 'new-2']
  );
});

test('an empty scope anchors an empty baseline so the greeting row persists', () => {
  const body = sectionOf(appSource, 'const loadStoredChatHistory', 'const DEFAULT_USER_REGEX_NAME');
  assert.match(body,
    /resetPersistedChatBaseline\(scopeId, savedChat\.length > 0 \? \(recoveredDrafts \? savedChat : loaded\) : \[\]\)/,
    'empty scope => empty baseline; the freshly built greeting must be written by the first save');
  assert.doesNotMatch(body, /resetPersistedChatBaseline\(scopeId, recoveredDrafts \? savedChat : loaded\);/,
    'the old phantom adoption (greeting counted as persisted) is gone');
});

test('useDataLoader assigns uuids but no longer runs a fire-and-forget chat copy', async () => {
  const loaderSource = await readFile(new URL('../src/composables/useDataLoader.mjs', import.meta.url), 'utf8');
  // P2-B: the normalizer is a shared helper for both load branches (index
  // path + legacy migration), so uuid assignment happens in exactly one place.
  const from = loaderSource.indexOf('const normalizeLoadedCharacter = (char, index, total)');
  assert.ok(from >= 0, 'the shared uuid/createdAt normalizer exists');
  const to = loaderSource.indexOf('const loadData = async () => {', from);
  assert.ok(to > from);
  const body = loaderSource.slice(from, to);
  assert.match(body, /char\.uuid = generateUUID\(\)/, 'uuid assignment stays');
  assert.match(body, /return migrated;/, 'the normalizer reports whether it changed the card');
  assert.doesNotMatch(body, /\.then\(oldChat/,
    'the fire-and-forget index→uuid chat copy is gone (migration-on-read replaced it)');
  assert.doesNotMatch(body, /deleteScopedStoredValue\('chat', index\)/,
    'the old numeric key deletion is gone — numeric rows stay as a migration backup');
});
