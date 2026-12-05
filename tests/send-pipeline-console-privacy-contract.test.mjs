// Send-pipeline console-privacy contract: the request/response path must not
// dump prompt or reply plaintext into the console.
//
// The WebView is remotely debuggable (chrome://inspect), so anything printed
// there leaves the device. The audit (2026-11-27, P0 #2) found the full AI
// reply + reasoning being logged unconditionally, plus a request logger that
// printed the whole system prompt and message list. Both are gone; the
// zero-plaintext diagnostic journal (requestDiagnostic behavior events) is the
// only sanctioned telemetry channel for this pipeline.
//
// Kept on purpose (no content): stream parse warnings and error-path
// console.error calls. The world-info trigger log moved into the zero-plaintext
// activity journal (batch A3, 2026-12-05) — only entry counts travel — and the
// manual-SSE fallback marks a journal stage instead of console.log.
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import test from 'node:test';

const read = (relative) => readFile(new URL(relative, import.meta.url), 'utf8');

// 2026-11-28: the pipeline's stage modules live in send-pipeline/ and are
// part of the same privacy surface as the composable itself.
const SEND_PIPELINE_SOURCES = async () => {
    const stageDir = new URL('../src/composables/send-pipeline/', import.meta.url);
    const stageFiles = (await readdir(stageDir)).filter((name) => name.endsWith('.mjs'));
    const sources = [['useMessageSender.mjs', await read('../src/composables/useMessageSender.mjs')]];
    for (const name of stageFiles) {
        sources.push([`send-pipeline/${name}`, await read(`../src/composables/send-pipeline/${name}`)]);
    }
    return sources;
};

test('the send pipeline no longer prints the AI reply or reasoning', async () => {
    const source = await read('../src/composables/useMessageSender.mjs');
    // "AI返回的完整内容" / "📬 AI 响应接收完毕" were the unconditional
    // console.groupCollapsed block logging the full assistant content.
    assert.ok(!source.includes('AI返回的完整内容'),
        'the send pipeline must not console.log the full AI reply — use the zero-plaintext requestDiagnostic journal instead');
    assert.ok(!source.includes('📬 AI 响应接收完毕'),
        'the AI-response console group was part of the plaintext leak and must not come back');
    assert.ok(!source.includes('Content Preview'),
        'the world-info trigger log must not print entry content previews (prompt material)');
    assert.ok(!source.includes('rawAssistantContentForLog'),
        'the plaintext log accumulators are dead code once the reply logger is gone');
    assert.ok(!source.includes('nativeReasoningForLog'),
        'the plaintext log accumulators are dead code once the reply logger is gone');
});

test('the request logger that printed the system prompt is gone', async () => {
    const sender = await read('../src/composables/useMessageSender.mjs');
    const utils = await read('../src/modules/utils.mjs');
    const app = await read('../src/modules/app.mjs');
    for (const [label, source] of [['useMessageSender.mjs', sender], ['utils.mjs', utils], ['app.mjs', app]]) {
        assert.ok(!source.includes('printAIRequestLogs'),
            `${label} must not reference printAIRequestLogs — it printed the whole system prompt and message list`);
        assert.ok(!source.includes('formatAIResponseForConsole'),
            `${label} must not reference formatAIResponseForConsole — it existed only to feed the reply leak`);
    }
    assert.ok(!utils.includes('AI 请求详情'),
        'utils.mjs must not keep the request-detail console group');
});

test('the UI-template analysis pipeline must not print model raw returns', async () => {
    // 2026-12-01 device finding: the batch and per-template analysis paths
    // logged the model's raw return (full reply text), and JSON.parse
    // SyntaxErrors carried quoted reply text into console.warn diagnostics
    // and the visible failure banner.
    const source = await read('../src/composables/useUiTemplatePipeline.mjs');
    assert.ok(!source.includes('原始返回'),
        'the UI-template analysis must not console.log the model raw return — it is full reply text');
    assert.ok(source.includes('parseUpdateJsonWithoutPlaintext'),
        'parse failures must travel through the content-free wrapper');
    // Exactly one direct engine-parser call is allowed: inside the wrapper
    // (after its definition). Any other call site would let the raw
    // SyntaxError — which quotes reply text — escape into warns and banners.
    const wrapperAt = source.indexOf('const parseUpdateJsonWithoutPlaintext');
    const directCalls = [...source.matchAll(/parseUiTemplateUpdateJson\(content\)/g)];
    assert.equal(directCalls.length, 1, 'the engine parser is called exactly once');
    assert.ok(directCalls.every(m => m.index > wrapperAt),
        'the engine parser call must stay inside the wrapper');
});

test('the send pipeline keeps only content-free console output', async () => {
    // Every remaining console.* call in the composable AND its stage modules
    // must be one of the audited content-free sites: status messages,
    // warnings with error objects, and error paths.
    const allowed = [
        "console.warn(`Invalid world info regex:",
        "console.warn('Error parsing stream chunk:', e);",
        "console.warn('[MessageSender] degenerate reply: reasoning without content, user should retry manually');",
        "console.error('Final chat save failed:', error);",
        "console.error('Unhandled generation failure:', error);",
        "console.error('Recovery chat save failed:', saveError);"
    ];
    for (const [label, source] of await SEND_PIPELINE_SOURCES()) {
        const calls = source.match(/^\s*console\.(log|warn|error)\b.*$/gm) || [];
        for (const call of calls) {
            const trimmed = call.trim();
            assert.ok(allowed.some(a => trimmed.startsWith(a)),
                `unexpected console call in the send pipeline (${label}): "${trimmed}" — it must stay free of message content or be removed`);
        }
    }
});

test('the pipeline journals its per-request diagnostics instead of console.log', async () => {
    // Batch A3 (2026-12-05): the world-info trigger log and the SSE-fallback
    // notice downgraded into the activity journal; console.log is banned from
    // the whole pipeline surface.
    const worldInfoScan = await read('../src/composables/send-pipeline/world-info-scan.mjs');
    const reader = await read('../src/composables/send-pipeline/chat-response-reader.mjs');
    for (const [label, source] of await SEND_PIPELINE_SOURCES()) {
        const logs = source.match(/^\s*console\.log\b.*$/gm) || [];
        assert.equal(logs.length, 0,
            `${label} must not console.log — diagnostics travel on the zero-plaintext journal (found: ${logs.join(" | ")})`);
    }
    assert.ok(worldInfoScan.includes("name: 'world_info_scan'"),
        'the world-info trigger summary journals counts as a behavior event');
    assert.ok(worldInfoScan.includes("requestDiagnostic?.behavior?.({"),
        'the summary rides the generation journal handle');
    assert.ok(!worldInfoScan.includes('console.groupCollapsed'),
        'the old console trigger group is gone from the scan stage');
    assert.ok(!worldInfoScan.includes("Matched Keys"),
        'matched keys must not be printed back out of the scan stage');
    assert.ok(!worldInfoScan.includes("entry.comment || 'Unnamed'"),
        'entry names must not be printed back out of the scan stage');
    assert.ok(reader.includes("requestDiagnostic?.stage('sse_fallback_parse')"),
        'the manual-SSE fallback marks a journal stage instead of console.log');
});
