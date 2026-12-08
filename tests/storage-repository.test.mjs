import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';

const createRepository = async () => {
  const kv = new Map();
  const secrets = new Map();
  const chats = new Map();
  const logs = [];
  const plugin = {
    async init() {},
    async kvSet({ key, json }) { kv.set(key, json); },
    async kvSetMany({ items }) { items.forEach(({ key, json }) => kv.set(key, json)); },
    async kvGet({ key }) { return { json: kv.get(key) ?? null }; },
    async kvGetMany({ keys }) { return { items: keys.map(key => ({ key, json: kv.get(key) ?? null })) }; },
    async kvRemove({ key }) { kv.delete(key); },
    async secretSet({ key, value }) { secrets.set(key, value); },
    async secretGet({ key }) { return { value: secrets.get(key) ?? null }; },
    async secretRemove({ key }) { secrets.delete(key); },
    async chatApply({ characterId, changesJson }) {
      const changes = JSON.parse(changesJson);
      const current = chats.get(characterId) || [];
      const rows = new Map(current.map((message, position) => [message.id, { message, position }]));
      changes.deletes.forEach(id => rows.delete(id));
      changes.upserts.forEach(item => rows.set(item.message.id, item));
      chats.set(characterId, [...rows.values()].sort((a, b) => a.position - b.position).map(row => row.message));
    },
    async chatGet({ characterId }) { return { json: JSON.stringify(chats.get(characterId) || []) }; },
    async chatReplace({ characterId, messagesJson }) { chats.set(characterId, JSON.parse(messagesJson)); },
    async chatDelete({ characterId }) { chats.delete(characterId); }
  };
  const window = { Capacitor: { Plugins: { NativeStorage: plugin } } };
  const context = vm.createContext({ window, console: { ...console, error: (...args) => logs.push(args.join(' ')) } });
  const source = await readFile(new URL('../src/modules/storage-repository.mjs', import.meta.url), 'utf8');
  const cleanSource = source.replace(/^export\s*\{([^}]*)\};\s*$/m, (_, exports) => {
    return exports.split(',').map(s => { const n = s.trim(); return 'window.' + n + ' = ' + n + ';\nglobalThis.' + n + ' = ' + n + ';'; }).join('\n');
  }).replace(/^export default\s+(\S+);\s*$/m, (_, name) => { return 'window.' + name + ' = ' + name + ';\nglobalThis.' + name + ' = ' + name + ';'; });
  vm.runInContext(cleanSource, context);
  return { repository: window.RPHStorage, kv, secrets, chats, plugin, logs };
};

test('settings secrets are excluded from SQLite JSON and restored from secure storage', async () => {
  const { repository, kv, secrets } = await createRepository();
  const settings = {
    model: 'example',
    apiKey: 'chat-secret',
    imageGenKey: 'image-secret',
    apiProviderKeys: { primary: 'provider-secret' }
  };

  await repository.set('rp_hub_settings', settings);
  const sqliteValue = JSON.parse(kv.get('rp_hub_settings'));
  assert.equal(sqliteValue.apiKey, '');
  assert.equal(sqliteValue.imageGenKey, '');
  assert.deepEqual(sqliteValue.apiProviderKeys, {});
  assert.equal(kv.get('rp_hub_settings').includes('chat-secret'), false);
  assert.equal(kv.get('rp_hub_settings').includes('provider-secret'), false);
  assert.equal(secrets.size, 1);

  const restored = await repository.get('rp_hub_settings');
  assert.equal(restored.apiKey, 'chat-secret');
  assert.equal(restored.imageGenKey, 'image-secret');
  assert.equal(restored.apiProviderKeys.primary, 'provider-secret');
});

test('novel_settings secrets ride the secret channel (novel workshop bridge)', async () => {
  const { repository, kv, secrets } = await createRepository();
  const novelSettings = {
    providerId: 'deepseek',
    apiUrl: 'https://api.deepseek.com/v1',
    apiKey: 'novel-secret',
    apiProviderKeys: { deepseek: 'novel-provider-secret', zhipu: 'novel-zhipu-secret' },
    model: 'example-model'
  };

  await repository.set('novel_settings', novelSettings);
  const sqliteValue = JSON.parse(kv.get('novel_settings'));
  assert.equal(sqliteValue.apiKey, '', 'apiKey must be blanked out in plain SQLite');
  assert.deepEqual(sqliteValue.apiProviderKeys, {}, 'apiProviderKeys must be blanked out in plain SQLite');
  assert.equal(kv.get('novel_settings').includes('novel-secret'), false);
  assert.equal(kv.get('novel_settings').includes('novel-provider-secret'), false);
  assert.equal(sqliteValue.providerId, 'deepseek', 'non-secret fields stay public');
  assert.equal(secrets.get('config:novel_settings') !== undefined, true, 'secrets must live in the secret channel');

  const restored = await repository.get('novel_settings');
  assert.equal(restored.apiKey, 'novel-secret');
  assert.equal(restored.apiProviderKeys.deepseek, 'novel-provider-secret');
  assert.equal(restored.apiProviderKeys.zhipu, 'novel-zhipu-secret');
});

test('novel library stays non-secret (no keys inside, plain SQLite is fine)', async () => {
  const { repository, kv, secrets } = await createRepository();
  await repository.set('novel_library', { version: 1, books: [{ id: 'b1', title: 'demo' }] });
  assert.equal(JSON.parse(kv.get('novel_library')).books[0].title, 'demo');
  assert.equal(secrets.has('config:novel_library'), false, 'library must not enter the secret channel');
});

test('chat repository applies per-row upserts and deletes', async () => {
  const { repository } = await createRepository();
  await repository.applyChatChanges('character-1', [
    { position: 0, message: { id: 'a', content: 'A' } },
    { position: 1, message: { id: 'b', content: 'B' } }
  ], []);
  await repository.applyChatChanges(
    'character-1',
    [{ position: 0, message: { id: 'b', content: 'edited' } }],
    ['a']
  );

  assert.deepEqual(
    JSON.parse(JSON.stringify(await repository.loadChat('character-1'))),
    [{ id: 'b', content: 'edited' }]
  );
});

test('corrupt JSON is preserved and cannot be overwritten after a failed read', async () => {
  const { repository, kv } = await createRepository();
  const key = 'rp_hub_characters';
  const raw = '[{"uuid":"saved-card",';
  kv.set(key, raw);
  await assert.rejects(repository.get(key), error => error.code === 'STORAGE_INVALID_JSON' && error.storageKey === key);
  await assert.rejects(repository.set(key, []), error => error.code === 'STORAGE_WRITE_BLOCKED');
  await assert.rejects(repository.remove(key), error => error.code === 'STORAGE_WRITE_BLOCKED');
  assert.equal(kv.get(key), raw);

  await repository.get('unrelated-missing-key');
  await assert.rejects(repository.set(key, []), error => error.code === 'STORAGE_WRITE_BLOCKED');
  kv.set(key, '[{"uuid":"repaired-card"}]');
  assert.equal((await repository.get(key))[0].uuid, 'repaired-card');
  await repository.set(key, []);
  assert.equal(kv.get(key), '[]', 'a successful reread permits an intentional empty value');
});

test('missing records allow defaults while present empty or wrongly shaped records fail', async () => {
  const { repository, kv } = await createRepository();
  assert.equal(await repository.get('rp_hub_characters'), undefined);
  // Invalid JSON still rejects for the frozen blob; valid non-array JSON no
  // longer does (P2-B: it left the array whitelist — D9 freeze, the only
  // reader is the migration path which Array.isArray-checks itself).
  for (const raw of ['', ' ']) {
    kv.set('rp_hub_characters', raw);
    await assert.rejects(repository.get('rp_hub_characters'));
    assert.equal(kv.get('rp_hub_characters'), raw);
  }
  kv.set('rp_hub_characters', '{}');
  assert.deepEqual(JSON.parse(JSON.stringify(await repository.get('rp_hub_characters'))), {},
    'the frozen blob is no longer shape-gated');
  for (const key of ['rp_hub_settings', 'rp_hub_user', 'rp_hub_memory_settings']) {
    kv.set(key, '[]');
    await assert.rejects(repository.get(key), error => error.code === 'STORAGE_INVALID_SHAPE');
  }
  kv.set('rp_hub_character_index', '{}');
  await assert.rejects(repository.get('rp_hub_character_index'), error => error.code === 'STORAGE_INVALID_SHAPE');
  kv.set('rp_hub_character_index', '[]');
  assert.deepEqual(JSON.parse(JSON.stringify(await repository.get('rp_hub_character_index'))), []);
  kv.set('rp_hub_character_card_abc', '[]');
  await assert.rejects(repository.get('rp_hub_character_card_abc'), error => error.code === 'STORAGE_INVALID_SHAPE');
  kv.set('rp_hub_character_card_abc', '{"uuid":"abc"}');
  assert.deepEqual(JSON.parse(JSON.stringify(await repository.get('rp_hub_character_card_abc'))), { uuid: 'abc' });
});

test('getMany returns order-preserving per-key results without failing the batch', async () => {
  const { repository, kv } = await createRepository();
  kv.set('rp_hub_character_card_a', '{"uuid":"a"}');
  kv.set('rp_hub_character_card_bad', '{"uuid":');           // corrupt JSON
  kv.set('rp_hub_character_card_shape', '[]');                // wrong shape
  const results = Array.from(await repository.getMany([
    'rp_hub_character_card_a',
    'rp_hub_character_card_missing',
    'rp_hub_character_card_bad',
    'rp_hub_character_card_shape',
    'rp_hub_character_card_z'
  ]));
  assert.equal(results.length, 5, 'one result per requested key');
  assert.deepEqual(results.map(r => r.key), [
    'rp_hub_character_card_a',
    'rp_hub_character_card_missing',
    'rp_hub_character_card_bad',
    'rp_hub_character_card_shape',
    'rp_hub_character_card_z'
  ], 'results preserve the caller key order');
  assert.deepEqual(JSON.parse(JSON.stringify(results[0].value)), { uuid: 'a' });
  assert.equal(results[1].value, undefined, 'a missing key degrades to undefined');
  assert.equal(results[1].error, undefined);
  assert.equal(results[2].error.code, 'STORAGE_INVALID_JSON');
  assert.equal(results[3].error.code, 'STORAGE_INVALID_SHAPE');
  assert.equal(results[4].value, undefined, 'a missing key at the tail stays undefined');
});

test('a corrupt card key blocks writes for that key only — never the roster', async () => {
  const { repository, kv } = await createRepository();
  kv.set('rp_hub_character_card_bad', '{"uuid":');
  await repository.getMany(['rp_hub_character_card_bad', 'rp_hub_character_card_ok']);
  await assert.rejects(
    () => repository.set('rp_hub_character_card_bad', { uuid: 'bad' }),
    error => error.code === 'STORAGE_WRITE_BLOCKED'
  );
  await repository.set('rp_hub_character_card_ok', { uuid: 'ok' });
  assert.deepEqual(JSON.parse(kv.get('rp_hub_character_card_ok')), { uuid: 'ok' },
    'an unrelated card key stays writable (per-key write ban, plan §5.2)');
});

test('getMany rejects secret-bearing keys and propagates bridge failures', async () => {
  const { repository, plugin } = await createRepository();
  await assert.rejects(
    () => repository.getMany(['rp_hub_settings']),
    /secret-bearing key/,
    'batch reads do not touch the secret channel — those keys go through get()'
  );
  plugin.kvGetMany = async () => { throw new Error('Synthetic bridge failure'); };
  await assert.rejects(() => repository.getMany(['rp_hub_presets']), /Synthetic bridge failure/,
    'a bridge-level failure is global and throws');
});

test('getMany rides one kvGetMany bridge call and falls back to localStorage reads', async () => {
  const { repository, kv, plugin } = await createRepository();
  let kvGetManyCalls = 0;
  const original = plugin.kvGetMany;
  plugin.kvGetMany = async (args) => {
    kvGetManyCalls += 1;
    assert.deepEqual(args.keys, ['k1', 'k2'], 'the requested keys ride the bridge verbatim');
    return original(args);
  };
  kv.set('k1', '{"a":1}');
  const results = Array.from(await repository.getMany(['k1', 'k2']));
  assert.equal(kvGetManyCalls, 1, 'exactly one bridge round-trip');
  assert.deepEqual(JSON.parse(JSON.stringify(results[0].value)), { a: 1 });
  assert.equal(results[1].value, undefined, 'a missing key degrades to undefined');
});

test('secret parse failures block public and secret replacement without logging the payload', async () => {
  const { repository, kv, secrets, logs } = await createRepository();
  const key = 'rp_hub_settings';
  const raw = 'private-synthetic-payload-is-not-json';
  kv.set(key, '{"apiKey":"","model":"saved"}');
  secrets.set(`config:${key}`, raw);
  await assert.rejects(repository.get(key), error => error.code === 'STORAGE_INVALID_JSON');
  await assert.rejects(repository.set(key, { apiKey: '', model: '' }), error => error.code === 'STORAGE_WRITE_BLOCKED');
  await assert.rejects(repository.setSecret(`config:${key}`, '{}'), error => error.code === 'STORAGE_WRITE_BLOCKED');
  await assert.rejects(repository.removeSecret(`config:${key}`), error => error.code === 'STORAGE_WRITE_BLOCKED');
  assert.equal(secrets.get(`config:${key}`), raw);
  assert.equal(kv.get(key), '{"apiKey":"","model":"saved"}');
  assert.ok(!logs.join('\n').includes(raw));
});

test('a corrupt chat blocks incremental changes, replacement, and deletion', async () => {
  const { repository, chats, plugin } = await createRepository();
  const saved = [{ id: 'saved', role: 'user', content: 'Saved message' }];
  chats.set('card', saved);
  plugin.chatGet = async () => ({ json: '[{"id":' });
  await assert.rejects(repository.loadChat('card'), error => error.code === 'STORAGE_INVALID_JSON');
  await assert.rejects(repository.applyChatChanges('card', [], ['saved']), error => error.code === 'STORAGE_WRITE_BLOCKED');
  await assert.rejects(repository.replaceChat('card', []), error => error.code === 'STORAGE_WRITE_BLOCKED');
  await assert.rejects(repository.deleteChat('card'), error => error.code === 'STORAGE_WRITE_BLOCKED');
  assert.deepEqual(chats.get('card'), saved);
  plugin.chatGet = async () => ({ json: '{}' });
  await assert.rejects(repository.loadChat('card'), error => error.code === 'STORAGE_INVALID_SHAPE');
});

test('native read errors do not allow callers to replace unread data', async () => {
  const { repository, kv, plugin } = await createRepository();
  kv.set('rp_hub_presets', '[{"name":"Saved"}]');
  plugin.kvGet = async () => { throw new Error('Synthetic bridge failure'); };
  await assert.rejects(repository.get('rp_hub_presets'), /Synthetic bridge failure/);
  await assert.rejects(repository.set('rp_hub_presets', []), error => error.code === 'STORAGE_WRITE_BLOCKED');
  assert.equal(kv.get('rp_hub_presets'), '[{"name":"Saved"}]');
});

test('setMany lands all keys in one batched call with secret extraction intact', async () => {
  const { repository, kv, secrets, plugin } = await createRepository();
  const batchedKeys = [];
  const originalMany = plugin.kvSetMany;
  plugin.kvSetMany = async (args) => { batchedKeys.push([...args.items.map(item => item.key)]); return originalMany(args); };
  await repository.setMany([
    { key: 'rp_hub_characters', value: [{ uuid: 'card-1' }] },
    { key: 'rp_hub_settings', value: { model: 'm', apiKey: 'secret-1' } },
    { key: 'rp_hub_presets', value: [] }
  ]);
  assert.equal(batchedKeys.length, 1, 'exactly one batched bridge call');
  assert.deepEqual(batchedKeys[0], ['rp_hub_characters', 'rp_hub_settings', 'rp_hub_presets']);
  const storedSettings = JSON.parse(kv.get('rp_hub_settings'));
  assert.equal(storedSettings.apiKey, '', 'secret extraction still applies per entry');
  assert.equal(kv.get('rp_hub_settings').includes('secret-1'), false, 'no secret leaks into plain SQLite');
  assert.equal(secrets.size, 1, 'the secret rode the secret channel first');
  assert.deepEqual(JSON.parse(kv.get('rp_hub_characters')), [{ uuid: 'card-1' }]);
});

test('setMany refuses duplicates, undefined values and blocked keys before writing anything', async () => {
  const { repository, kv, plugin } = await createRepository();
  await assert.rejects(
    () => repository.setMany([{ key: 'rp_hub_characters', value: [] }, { key: 'rp_hub_characters', value: [] }]),
    /duplicate key/
  );
  await assert.rejects(
    () => repository.setMany([{ key: 'rp_hub_settings', value: undefined }]),
    /value is undefined/
  );
  // A blocked key aborts the whole batch — no partial application.
  kv.set('rp_hub_settings', '{"model":"saved"}');
  plugin.kvGet = async () => { throw new Error('Synthetic bridge failure'); };
  await assert.rejects(repository.get('rp_hub_settings'), /Synthetic bridge failure/);
  plugin.kvGet = async ({ key }) => ({ json: kv.get(key) ?? null });
  let batchCalls = 0;
  const originalMany = plugin.kvSetMany;
  plugin.kvSetMany = async (args) => { batchCalls += 1; return originalMany(args); };
  await assert.rejects(
    () => repository.setMany([
      { key: 'rp_hub_presets', value: [] },
      { key: 'rp_hub_settings', value: { model: 'overwritten' } }
    ]),
    error => error.code === 'STORAGE_WRITE_BLOCKED'
  );
  assert.equal(batchCalls, 0, 'a blocked key aborts the batch before any write');
  assert.equal(kv.has('rp_hub_presets'), false, 'no entry of the aborted batch landed');
  assert.equal(kv.get('rp_hub_settings'), '{"model":"saved"}', 'the unread source stays intact');
});

test('native kvSetMany writes inside a single SQLite transaction', async () => {
  const [pluginSource, dbSource] = await Promise.all([
    readFile(new URL('../android/app/src/main/java/com/roleplayhub/app/NativeStoragePlugin.java', import.meta.url), 'utf8'),
    readFile(new URL('../android/app/src/main/java/com/roleplayhub/app/RoleplayDatabase.java', import.meta.url), 'utf8')
  ]);
  assert.match(pluginSource, /public void kvSetMany\(PluginCall call\)/, 'plugin exposes the batched write');
  const from = dbSource.indexOf('void putValues(JSONArray items)');
  const to = dbSource.indexOf('String getValue(String key)', from);
  assert.ok(from >= 0 && to > from, 'putValues exists');
  const putValues = dbSource.slice(from, to);
  assert.match(putValues, /beginTransaction\(\)/);
  assert.match(putValues, /setTransactionSuccessful\(\)/, 'the batch commit is transactional');
});

test('getChat falls back to row-by-row reads when a row exceeds the CursorWindow limit', async () => {
  const dbSource = await readFile(new URL('../android/app/src/main/java/com/roleplayhub/app/RoleplayDatabase.java', import.meta.url), 'utf8');
  assert.match(dbSource, /catch \(SQLiteBlobTooBigException tooBig\)/, 'oversized-row failure is caught');
  const from = dbSource.indexOf('private JSONArray getChatRowByRow');
  const to = dbSource.indexOf('void applyChatChanges', from);
  assert.ok(from >= 0 && to > from, 'row-by-row fallback exists');
  const fallback = dbSource.slice(from, to);
  assert.match(fallback, /simpleQueryForString/, 'payloads bypass the CursorWindow');
  assert.match(fallback, /new String\[\]\{"message_id", "status"\}/, 'small columns still read via cursor');
});

test('saveData persists the global kv keys through one setStoredMany batch', async () => {
  const app = await readFile(new URL('../src/modules/app.mjs', import.meta.url), 'utf8');
  const from = app.indexOf('const kvEntries = [');
  const to = app.indexOf('await setStoredMany(kvEntries);', from);
  assert.ok(from >= 0 && to > from, 'saveData builds one kv batch');
  const batch = app.slice(from, to);
  // P2-B: characters are NOT in the batch anymore — they ride the single
  // per-row writer right after it (still inside segment A).
  assert.ok(!batch.includes("'characters'"), 'the roster blob left the global kv batch');
  const afterBatch = app.slice(to, app.indexOf('} catch (e)', to));
  assert.match(afterBatch, /await characterStore\.persistCharactersNow\(\)/,
    'the per-row writer runs inside segment A after the batch');
  for (const name of ['settings', 'presets', 'preset_groups', 'preset_definitions_version',
    'deleted_default_presets', 'regex', 'global_regex', 'worldinfo', 'global_worldinfo',
    'worldinfo_settings', 'global_ui_templates', 'active_tools', 'user', 'user_profiles', 'active_profile_id']) {
    assert.ok(batch.includes(`'${name}'`), `key ${name} rides the batch`);
  }
  assert.match(batch, /if \(_initComplete\)/, 'persona keys stay gated on init completion');
});

test('native kvGetMany reads every key through SQLiteStatement, never a Cursor (P2-B)', async () => {
  const [pluginSource, dbSource] = await Promise.all([
    readFile(new URL('../android/app/src/main/java/com/roleplayhub/app/NativeStoragePlugin.java', import.meta.url), 'utf8'),
    readFile(new URL('../android/app/src/main/java/com/roleplayhub/app/RoleplayDatabase.java', import.meta.url), 'utf8')
  ]);
  assert.match(pluginSource, /public void kvGetMany\(PluginCall call\)/, 'the plugin exposes the batched read');
  assert.match(pluginSource, /database\.getValues\(keyList\)/);
  assert.match(pluginSource, /keys are required/, 'empty key lists are rejected');
  const from = dbSource.indexOf('JSONArray getValues(List<String> keys)');
  const to = dbSource.indexOf('void removeValue(String key)', from);
  assert.ok(from >= 0 && to > from, 'getValues exists');
  const getValues = dbSource.slice(from, to);
  assert.match(getValues, /simpleQueryForString/, 'values bypass the CursorWindow (the 10-19 red line)');
  assert.match(getValues, /catch \(SQLiteDoneException noRow\)/, 'a missing key resolves as null, not a batch failure');
  assert.ok(!getValues.includes('Cursor'), 'zero Cursor queries inside getValues');
  assert.match(getValues, /for \(int index = 0/, 'every key is read through its own statement');
  assert.match(getValues, /JSONObject\.NULL/, 'missing keys carry an explicit null json');
});

test('native durability details: atomic media write and synchronous secret commits', async () => {
  const pluginSource = await readFile(new URL('../android/app/src/main/java/com/roleplayhub/app/NativeStoragePlugin.java', import.meta.url), 'utf8');
  const mediaFrom = pluginSource.indexOf('public void mediaWriteDataUrl');
  const mediaTo = pluginSource.indexOf('public void exportFile', mediaFrom);
  assert.ok(mediaFrom >= 0 && mediaTo > mediaFrom, 'mediaWriteDataUrl exists');
  const media = pluginSource.slice(mediaFrom, mediaTo);
  assert.match(media, /"\.tmp"/, 'media payload is written to a temp file first');
  assert.match(media, /getFD\(\)\.sync\(\)/, 'the temp file is fsynced before rename');
  assert.match(media, /temp\.renameTo\(target\)/, 'the completed file is renamed into place');
  assert.match(pluginSource, /putString\(key, encrypt\(value\)\)\.commit\(\)/, 'secretSet commits synchronously');
  assert.match(pluginSource, /edit\(\)\.remove\(key\)\.commit\(\)/, 'secretRemove commits synchronously');
  assert.doesNotMatch(pluginSource.slice(pluginSource.indexOf('public void secretSet')), /\.apply\(\)/, 'no async secret writes remain');
});

test('deleteFragments keeps the write-block guard parity with deleteChat', async () => {
  const source = await readFile(new URL('../src/modules/storage-repository.mjs', import.meta.url), 'utf8');
  const from = source.indexOf('async deleteFragments(');
  const to = source.indexOf('async writeMediaDataUrl', from);
  assert.ok(from >= 0 && to > from, 'deleteFragments exists');
  assert.match(source.slice(from, to), /assertWritable\(`fragments:/, 'scope writes are guarded');
});
