// Active-tool domain wiring (architecture slimming B1b, step 3).
//
// useActiveToolPipeline used to take a 30-key deps bag and useMessageSender
// carried ten active-tool keys next to its other 74. Both now take the domain
// as ONE object — activeToolsDomain, assembled in app.mjs from the chatState
// refs, the queue abort bridge and the operations of that domain only — and
// the pipeline groups its four search backends behind toolSearchers. The
// tests parse the real destructuring and the real call sites (AGENTS.md §2.3:
// new composables take a domain object, never a bag of loose keys), so a key
// creeping back in, or a member from another domain slipping into the domain
// object, fails here.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const espree = require('espree');

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const pipelineSource = readFileSync(join(root, 'src/composables/useActiveToolPipeline.mjs'), 'utf8');
const senderSource = readFileSync(join(root, 'src/composables/useMessageSender.mjs'), 'utf8');
const appSource = readFileSync(join(root, 'src/modules/app.mjs'), 'utf8');

const parse = (source) => espree.parse(source, { ecmaVersion: 'latest', sourceType: 'module', loc: true });

const walk = (node, visit) => {
    if (!node || typeof node.type !== 'string') return;
    visit(node);
    for (const key of Object.keys(node)) {
        if (['loc', 'range', 'start', 'end'].includes(key)) continue;
        const value = node[key];
        if (Array.isArray(value)) value.forEach(child => walk(child, visit));
        else if (value && typeof value.type === 'string') walk(value, visit);
    }
};

// Keys of every `const { … } = <from>;` destructuring in the source, in
// source order. A key is its property name, whatever its value side is
// (plain, renamed or defaulted).
const destructureKeys = (source, from) => {
    const keys = [];
    walk(parse(source), (node) => {
        if (node.type !== 'VariableDeclarator' || node.id?.type !== 'ObjectPattern') return;
        if (node.init?.type !== 'Identifier' || node.init.name !== from) return;
        for (const prop of node.id.properties) {
            if (prop.type !== 'Property' || prop.computed) throw new Error(`unsupported destructuring property at line ${prop.loc.start.line}`);
            keys.push(prop.key.name ?? prop.key.value);
        }
    });
    return keys;
};

// Keys of the object literal passed to `callee({ … })`, in source order.
const callSiteKeys = (source, callee) => {
    const keys = [];
    walk(parse(source), (node) => {
        if (node.type !== 'CallExpression' || node.callee?.type !== 'Identifier' || node.callee.name !== callee) return;
        const argument = node.arguments[0];
        if (argument?.type !== 'ObjectExpression') throw new Error(`${callee}() is not handed an object literal`);
        for (const prop of argument.properties) {
            if (prop.type !== 'Property' || prop.computed) throw new Error(`unsupported property in the ${callee}() call at line ${prop.loc.start.line}`);
            keys.push(prop.key.name ?? prop.key.value);
        }
    });
    return keys;
};

// Keys of the object literal a `const <name> = { … };` is initialized with.
const objectLiteralKeys = (source, name) => {
    const keys = [];
    walk(parse(source), (node) => {
        if (node.type !== 'VariableDeclarator' || node.id?.type !== 'Identifier' || node.id.name !== name) return;
        if (node.init?.type !== 'ObjectExpression') throw new Error(`${name} is not an object literal`);
        for (const prop of node.init.properties) {
            if (prop.type !== 'Property' || prop.computed) throw new Error(`unsupported property in ${name} at line ${prop.loc.start.line}`);
            keys.push(prop.key.name ?? prop.key.value);
        }
    });
    return keys;
};

const sorted = (names) => [...names].sort();
// The family as the sender used to spell it: every loose key that mentions
// the active tools. Matches the ten keys of the flat wiring and nothing else.
const isFamilyKey = (name) => /activeTool/i.test(name);

// Local names bound by the static import declarations of a source.
const importedNames = (source) => {
    const names = [];
    walk(parse(source), (node) => {
        if (node.type !== 'ImportDeclaration') return;
        for (const specifier of node.specifiers) names.push(specifier.local.name);
    });
    return names;
};

const MODULE_HELPERS = [
    'attachActiveToolCallsToAssistant',
    'formatActiveToolErrorContext',
    'formatActiveToolResultContext',
    'isKeywordActiveTool',
    'isMemoryActiveTool',
    'isPluginActiveTool',
    'isWebActiveTool',
    'normalizeActiveToolResultContext'
];
// In the order the pipeline destructures them.
const SEARCHERS = [
    'executePluginToolSearch',
    'searchDialogueByKeywordForTool',
    'searchWebByTavilyForTool',
    'searchMemoryLedgerForTool'
];

const pipelineDeps = destructureKeys(pipelineSource, 'deps');
const pipelineDomain = destructureKeys(pipelineSource, 'activeToolsDomain');
const pipelineSearchers = destructureKeys(pipelineSource, 'toolSearchers');
const senderDeps = destructureKeys(senderSource, 'deps');
const senderDomain = destructureKeys(senderSource, 'activeToolsDomain');
const domainMembers = objectLiteralKeys(appSource, 'activeToolsDomain');
const senderSite = callSiteKeys(appSource, 'useMessageSender');
const pipelineSite = callSiteKeys(appSource, 'useActiveToolPipeline');

// ---- the parsers see the real code (rehearsed counts, 2026-12-19) ----

test('parsers: the real sources yield the expected non-empty shapes', () => {
    // Before B1b step 3 these were 30 and 10 (the flat wiring). The sender's
    // total dep count is deliberately not pinned: its other deps are not
    // this guard's business.
    assert.equal(pipelineDeps.length, 9, 'useActiveToolPipeline deps keys');
    assert.equal(senderDomain.length, 10, 'sender destructures the ten family names from the domain');
    assert.equal(pipelineDomain.length, 11, 'pipeline destructures eleven family names from the domain');
    assert.equal(domainMembers.length, 19, 'the domain object assembled in app.mjs');
    assert.equal(pipelineSite.length, 9, 'app.mjs hands useActiveToolPipeline 9 keys');
    assert.deepEqual(pipelineSearchers, SEARCHERS);
});

test('parsers: a destructuring key is its property name, whatever the value side is', () => {
    assert.deepEqual(
        destructureKeys("const { a, b: renamed, c = {}, 'd': e } = deps;", 'deps'),
        ['a', 'b', 'c', 'd']
    );
    assert.deepEqual(destructureKeys('const { x } = other;', 'deps'), [], 'only the requested source is read');
    assert.deepEqual(callSiteKeys('const { a } = useThing({ a, b: c, "d": e });', 'useThing'), ['a', 'b', 'd']);
    assert.deepEqual(objectLiteralKeys('const thing = { a, b: c };', 'thing'), ['a', 'b']);
});

// ---- useActiveToolPipeline ----

test('useActiveToolPipeline takes at most ten deps keys, the domain among them', () => {
    assert.ok(pipelineDeps.length <= 10, `deps keys: ${pipelineDeps.join(', ')}`);
    assert.deepEqual(pipelineDeps, [
        'activeToolsDomain', 'toolSearchers', 'memorySettings', 'currentCharacter', 'createAbortReason',
        'appendAssistantResponseError', 'saveChatHistoryNow', 'getCurrentChatStorageScopeId', 'generateResponse'
    ]);
});

test('useActiveToolPipeline reaches the family only through the domain object', () => {
    for (const name of [...pipelineDomain, ...SEARCHERS]) {
        assert.ok(!pipelineDeps.includes(name), `${name} is not a loose deps key`);
    }
    assert.ok(!pipelineDeps.some(isFamilyKey) || pipelineDeps.filter(isFamilyKey).join() === 'activeToolsDomain', 'no loose family key in deps');
});

test('useActiveToolPipeline imports the pure tool helpers instead of taking them as deps', () => {
    const imported = importedNames(pipelineSource);
    for (const name of [...MODULE_HELPERS, ...SEARCHERS]) {
        assert.ok(!pipelineDeps.includes(name), `${name} is not a dep`);
        assert.ok(!pipelineDomain.includes(name), `${name} is not a domain member`);
    }
    for (const name of MODULE_HELPERS) {
        assert.ok(imported.includes(name), `${name} is imported`);
    }
    for (const name of SEARCHERS) {
        assert.ok(!imported.includes(name), `${name} is a search backend reached through toolSearchers, not an import`);
    }
    assert.deepEqual(pipelineSearchers, SEARCHERS);
});

test('useActiveToolPipeline reads no family state the domain object does not hold', () => {
    for (const name of pipelineDomain) {
        assert.ok(domainMembers.includes(name), `${name} is a member of activeToolsDomain`);
    }
    // The names it used to destructure straight from deps are all accounted
    // for: domain members, searchers, module imports or the seven remaining deps.
    for (const name of ['activeToolHandoffPending', 'activeToolQueueRunning', 'activeToolContinuationPending',
        'activeToolContinuationHasResponse', 'getActiveToolQueueAbortController', 'setActiveToolQueueAbortController',
        'promoteActiveToolCallsFromAssistant', 'buildActiveToolCallFromUi', 'findActiveToolCallsInAssistantMessage',
        'updateActiveToolResultContext', 'markActiveToolInlineWorkCancelled']) {
        assert.ok(pipelineDomain.includes(name), `${name} comes from the domain object`);
    }
});

// ---- useMessageSender ----

test('useMessageSender takes the family as the one key activeToolsDomain', () => {
    assert.deepEqual(senderDeps.filter(isFamilyKey), ['activeToolsDomain']);
});

test('useMessageSender destructures exactly the ten family names from the domain', () => {
    assert.deepEqual(sorted(senderDomain), sorted([
        'pendingActiveToolContext', 'activeToolContinuationMessageId', 'activeToolContinuationToolCallId',
        'activeToolContinuationHasResponse', 'appendActiveToolReminderToLatestUserMessage', 'buildActiveToolSystemPrompt',
        'buildActiveToolResultPayload', 'resetActiveToolResultContext', 'promoteActiveToolCallsFromAssistant',
        'handleActiveToolCallFromAssistant'
    ]));
    for (const name of senderDomain) {
        assert.ok(!senderDeps.includes(name), `${name} is not a loose deps key any more`);
    }
});

// ---- app.mjs ----

test('app.mjs assembles the domain object from exactly what the two composables read', () => {
    const consumed = new Set([...senderDomain, ...pipelineDomain]);
    assert.deepEqual(sorted(domainMembers), sorted(consumed));
    assert.equal(new Set(domainMembers).size, domainMembers.length, 'no duplicate member');
});

test('app.mjs hands both composables the domain object, never a loose family key', () => {
    assert.deepEqual(senderSite.filter(isFamilyKey), ['activeToolsDomain']);
    assert.deepEqual(pipelineSite.filter(isFamilyKey), ['activeToolsDomain']);
    for (const name of [...senderDomain, ...pipelineDomain]) {
        assert.ok(!senderSite.includes(name) && !pipelineSite.includes(name), `${name} travels inside activeToolsDomain only`);
    }
});

test('app.mjs hands each composable exactly the keys it destructures', () => {
    assert.deepEqual(pipelineSite, pipelineDeps, 'useActiveToolPipeline call site');
    // A key the sender destructures but app.mjs never hands would be
    // undefined at runtime; three keys are handed the other way round and
    // never destructured (memory / formatting leftovers from earlier moves,
    // outside the tool domain). Pinned so neither list can quietly grow.
    for (const name of senderDeps) assert.ok(senderSite.includes(name), `${name} is handed to useMessageSender`);
    assert.deepEqual(
        senderSite.filter(name => !senderDeps.includes(name)),
        ['getRetainedRecentMemoryTurns', 'escapeXmlAttribute', 'indentXmlText']
    );
});

test('app.mjs keeps the tool queue entry late-bound inside the domain object', () => {
    assert.match(
        appSource,
        /handleActiveToolCallFromAssistant: \(\.\.\.args\) => activeToolPipeline\.handleActiveToolCallFromAssistant\(\.\.\.args\)/,
        'the domain carries the late-bound wrapper, not the pipeline function'
    );
    const declaredAt = appSource.indexOf('let activeToolPipeline = null;');
    const domainAt = appSource.indexOf('const activeToolsDomain = {');
    assert.ok(declaredAt > -1 && declaredAt < domainAt, 'the late binding is declared before the domain object');
    assert.ok(
        appSource.indexOf('activeToolPipeline = { handleActiveToolCallFromAssistant };') > appSource.indexOf('} = useActiveToolPipeline({'),
        'the binding is assigned after the pipeline is wired'
    );
});
