// Contract: native chat read defence + integrity audit (data-safety P1,
// plan §5.3/§5.4). Java-side behaviour is pinned by text assertions per the
// repo's contract-test convention (AGENTS.md §2.2); the SQL itself runs only
// on device, so the pure JS aggregation in chat-integrity.mjs carries the
// runtime classification tests.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const databaseSource = await readFile(new URL('../android/app/src/main/java/com/roleplayhub/app/RoleplayDatabase.java', import.meta.url), 'utf8');
const pluginSource = await readFile(new URL('../android/app/src/main/java/com/roleplayhub/app/NativeStoragePlugin.java', import.meta.url), 'utf8');
// (arch slimming C1: the export orchestration lives in useDiagnosticsExport)
const diagnosticsExportSource = await readFile(new URL('../src/composables/useDiagnosticsExport.mjs', import.meta.url), 'utf8');

test('chatGet orders by position with a message_id tiebreaker in both read paths', () => {
    const tiebreaks = databaseSource.match(/position ASC, message_id ASC/g) || [];
    assert.equal(tiebreaks.length, 3,
        'getChatWithCursor, getChatRowByRow AND the recycle snapshot reader forEachChatRow all need the deterministic tiebreaker');
    assert.ok(!/orderBy:|"position ASC"\)/.test(databaseSource.replace(/position ASC, message_id ASC/g, '')),
        'no bare position-only ORDER BY remains');
    assert.ok(!databaseSource.includes('updated_at ASC'),
        'the tiebreaker is message_id, never updated_at (no cross-generation Frankenstein list)');
});

test('DATABASE_VERSION = 3 retires the fragments table (data-safety P2-C)', () => {
    assert.match(databaseSource, /DATABASE_VERSION = 3;/,
        'v3 drops memory_fragments; any further schema change is a new batch');
    // onCreate must not create the retired table/index, nor seed the
    // reader-less schema_version row (C2: the app_meta table itself stays).
    const createBody = databaseSource.slice(databaseSource.indexOf('public void onCreate'), databaseSource.indexOf('public void onUpgrade'));
    assert.ok(!createBody.includes('memory_fragments'), 'onCreate must not create the retired table');
    assert.ok(!createBody.includes('INSERT INTO app_meta'), 'onCreate must not write the dead schema_version row');
    assert.match(createBody, /CREATE TABLE app_meta/, 'the app_meta table itself is kept (C2)');
    // onUpgrade drops the table and its index for every pre-v3 database.
    const upgradeBody = databaseSource.slice(databaseSource.indexOf('public void onUpgrade'));
    assert.match(upgradeBody, /oldVersion < 3/, 'upgrade path handles pre-v3 databases');
    assert.match(upgradeBody, /DROP TABLE IF EXISTS memory_fragments/, 'fragments table is dropped on upgrade');
    assert.match(upgradeBody, /DROP INDEX IF EXISTS idx_memory_fragments_character/, 'fragments index is dropped on upgrade');
});

// P2-C reverse assertion: the retired fragment-deletion bridge must stay
// gone, everywhere. (The read/apply channel — getMemoryFragments /
// applyMemoryFragments / memoryList / memoryApply — is zero-caller dead code
// that the plan deliberately leaves out of scope; it must not regain a
// delete counterpart either.)
test('the fragment deletion channel stays retired repo-wide (P2-C)', async () => {
    const { readdir } = await import('node:fs/promises');
    const walk = async (dir) => {
        const entries = await readdir(dir, { withFileTypes: true });
        const files = [];
        for (const entry of entries) {
            if (entry.isDirectory()) files.push(...await walk(new URL(entry.name + '/', dir)));
            else files.push(new URL(entry.name, dir));
        }
        return files;
    };
    const roots = [
        [new URL('../src/modules/', import.meta.url), ['.mjs']],
        [new URL('../android/app/src/main/java/com/roleplayhub/app/', import.meta.url), ['.java']]
    ];
    const banned = ['deleteMemoryFragments', 'memoryDelete', 'deleteFragments', 'FRAGMENT_FAMILY'];
    const offenders = [];
    for (const [root, exts] of roots) {
        const files = (await walk(root)).filter(url => exts.some(ext => url.href.endsWith(ext)));
        const sources = await Promise.all(files.map(async url => readFile(url, 'utf8')));
        files.forEach((url, index) => {
            for (const literal of banned) {
                if (sources[index].includes(literal)) offenders.push(`${url.pathname.split('/').pop()} contains ${literal}`);
            }
        });
    }
    assert.deepEqual(offenders, [], `retired fragment literals must stay gone:\n${offenders.join('\n')}`);
});

// ---- Pure JS aggregation: buildChatIntegrityReport -----------------------------------

const stripExports = (source) => source
    .replace(/^import\s[^;]*;\s*$/gm, '')
    .replace(/^export\s*\{([^}]*)\};\s*$/m, (_, exports) => {
        return exports.split(',').map(s => { const n = s.trim(); return 'window.' + n + ' = ' + n + ';\nglobalThis.' + n + ' = ' + n + ';'; }).join('\n');
    })
    .replace(/^export default\s+(\S+);\s*$/m, (_, name) => { return 'window.' + name + ' = ' + name + ';\nglobalThis.' + name + ' = ' + name + ';'; });

const loadChatIntegrity = async () => {
    const context = vm.createContext({ window: {} });
    // story-branch.mjs first (no imports itself): its exported helpers become
    // context globals, satisfying chat-integrity's stripped import.
    const branchSource = await readFile(new URL('../src/modules/story-branch.mjs', import.meta.url), 'utf8');
    vm.runInContext(stripExports(branchSource), context);
    const source = await readFile(new URL('../src/modules/chat-integrity.mjs', import.meta.url), 'utf8');
    vm.runInContext(stripExports(source), context);
    return context.window.RPHChatIntegrity;
};

const CHAR_A = '8df1dfa5-2445-48d8-a945-c3234eb21451';
const CHAR_B = '0e1c2c74-6f5e-4a35-9e01-1d0d5cb41f30';
const CHAR_GONE = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';

test('buildChatIntegrityReport classifies healthy, collapsed and orphan scopes', async () => {
    const integrity = await loadChatIntegrity();
    const rows = [
        { characterId: CHAR_A, messages: 20, positions: 20, latestSaved: 1000 },
        { characterId: CHAR_A + '__branch__b1', messages: 10, positions: 10, latestSaved: 1001 },
        // The 10-19 shape: 94 messages squeezed into 60 positions.
        { characterId: CHAR_B, messages: 94, positions: 60, latestSaved: 1002 },
        { characterId: CHAR_GONE, messages: 3, positions: 3, latestSaved: 1003 },
        // Branch scope whose owner exists but the branch row is gone.
        { characterId: CHAR_A + '__branch__ghost', messages: 2, positions: 2, latestSaved: 1004 }
    ];
    const characters = [{ uuid: CHAR_A }, { uuid: CHAR_B }];
    const branchesByCharacterId = { [CHAR_A]: [{ id: 'main' }, { id: 'b1' }], [CHAR_B]: [{ id: 'main' }] };
    const report = JSON.parse(JSON.stringify(
        integrity.buildChatIntegrityReport(rows, characters, branchesByCharacterId)
    ));

    assert.deepEqual(report.healthy.map(r => r.scopeId).sort(), [CHAR_A, CHAR_A + '__branch__b1'].sort());
    assert.equal(report.collapsed.length, 1);
    assert.equal(report.collapsed[0].scopeId, CHAR_B);
    assert.equal(report.collapsed[0].messages, 94);
    assert.equal(report.collapsed[0].positions, 60);
    assert.equal(report.collapsed[0].overflow, 34, 'overflow = messages - positions');
    assert.equal(report.orphan.length, 2);
    const orphanReasons = Object.fromEntries(report.orphan.map(r => [r.scopeId, r.reason]));
    assert.equal(orphanReasons[CHAR_GONE], 'character_missing', 'deleted-character scopes are orphaned');
    assert.equal(orphanReasons[CHAR_A + '__branch__ghost'], 'branch_missing', 'ghost branch scopes are orphaned');
});

test('buildChatIntegrityReport tolerates empty and malformed audit rows', async () => {
    const integrity = await loadChatIntegrity();
    const empty = JSON.parse(JSON.stringify(integrity.buildChatIntegrityReport([], [], {})));
    assert.deepEqual(empty, { healthy: [], collapsed: [], orphan: [] });
    const report = JSON.parse(JSON.stringify(integrity.buildChatIntegrityReport(
        [null, {}, { characterId: 'x', messages: 'bad', positions: 0 }],
        [],
        {}
    )));
    assert.equal(report.orphan.length, 1, 'the garbage row is reported as orphan (character_missing)');
    assert.equal(report.orphan[0].messages, 0, 'non-numeric counts degrade to 0');
});

test('numeric scope ids classify as legacy_numeric, not character_missing (P2-B §5.6, P2-E semantics)', async () => {
    const integrity = await loadChatIntegrity();
    // Numeric scopes are the pre-uuid chat rows. Since data-safety P2-E the
    // startup batch adoption adopts and purges them, so a post-upgrade
    // steady state trends to ZERO: every residual legacy_numeric row IS an
    // adoption-failure item (unmappable index, gated uuid scope, or a scope
    // whose pass hit the 3-strike terminal state) — the "无法过继" report
    // carrier. They still must not pollute the character_missing list.
    const rows = [
        { characterId: '0', messages: 5, positions: 5, latestSaved: 1000 },
        { characterId: '12', messages: 3, positions: 3, latestSaved: 1001 },
        { characterId: '0__branch__1', messages: 2, positions: 2, latestSaved: 1002 },
        { characterId: 'a1b2', messages: 1, positions: 1, latestSaved: 1003 }
    ];
    const report = JSON.parse(JSON.stringify(integrity.buildChatIntegrityReport(rows, [], {})));
    assert.equal(report.orphan.length, 4);
    const reasons = Object.fromEntries(report.orphan.map(r => [r.scopeId, r.reason]));
    assert.equal(reasons['0'], 'legacy_numeric');
    assert.equal(reasons['12'], 'legacy_numeric');
    assert.equal(reasons['a1b2'], 'character_missing', 'alphanumeric ids stay true orphans');
    // A numeric branch scope under a numeric owner is still legacy-shaped.
    assert.equal(reasons['0__branch__1'], 'legacy_numeric');
});

test('chatAudit is a read-only aggregate SQL exposed through the plugin bridge', () => {
    const from = databaseSource.indexOf('JSONArray chatAudit()');
    assert.ok(from >= 0, 'RoleplayDatabase exposes chatAudit');
    const to = databaseSource.indexOf('JSONArray getMemoryFragments', from);
    const auditBody = databaseSource.slice(from, to);
    assert.match(auditBody, /getReadableDatabase\(\)\.rawQuery/, 'the audit runs on the read-only connection');
    assert.match(auditBody, /COUNT\(\*\) AS messages/);
    assert.match(auditBody, /COUNT\(DISTINCT position\) AS positions/);
    assert.match(auditBody, /MAX\(updated_at\) AS latest_saved/);
    assert.match(auditBody, /GROUP BY character_id/);
    assert.ok(!auditBody.includes('getWritableDatabase'), 'the audit must never write');
    assert.match(pluginSource, /@PluginMethod\s+public void chatAudit\(PluginCall call\)/,
        'the plugin bridge exposes chatAudit');
    assert.match(pluginSource, /database\.chatAudit\(\)/);
});

test('the diagnostics export carries the chatIntegrity section', () => {
    assert.match(diagnosticsExportSource, /import \{ buildChatIntegrityReport \} from '\.\.\/modules\/chat-integrity\.mjs';/);
    const from = diagnosticsExportSource.indexOf('const buildChatIntegritySection');
    assert.ok(from >= 0);
    const to = diagnosticsExportSource.indexOf('const exportRequestDiagnostics', from);
    const section = diagnosticsExportSource.slice(from, to);
    assert.match(section, /nativeStorage\?\.chatAudit/, 'the native bridge is the data source');
    assert.match(section, /buildChatIntegrityReport\(rows, characters\.value, branchesByCharacterId\)/,
        'the audit rows are joined with the character/branch registry');
    assert.match(section, /return null;/, 'desktop/web without the bridge exports null, not a fake report');
    const exportBody = diagnosticsExportSource.slice(to, diagnosticsExportSource.indexOf('const clearRequestDiagnostics', to));
    assert.match(exportBody, /envelope\.chatIntegrity = await buildChatIntegritySection\(\)/,
        'the export envelope embeds the integrity report');
});
