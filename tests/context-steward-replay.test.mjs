// Context steward replay bench (plan v2 §六 / idle task book M0.1).
//
// Drives the REAL scheduler (memory-summary.computePendingBatch) and the REAL
// assembler (send-pipeline/message-assembly.buildBaseMessages) turn by turn
// over a synthetic two-floors-per-turn conversation, and locks the metrics the
// steward milestones are gated on:
//
//   blind band   — turns neither inside the request window nor covered by a
//                  completed digest (plan §一 target: 0 at every request)
//   append-only  — between two requests with no landing digest, the history
//                  floor sequence may only grow at the tail (plan rule 1)
//   first digest — the first request a batch digest is visible at (M1: 21)
//
// Accounting notes: a digest lands during the reconcile that runs AFTER send
// n, so it is first visible to request n+1 — the strict request-time reading
// the plan's numbers (9–20 blind band from request 29) are computed with.
//
// "characterization" tests pin today's defective behavior so the M1/M2 delta
// stays reviewable; "target" tests are the milestone exit gates, skipped until
// the milestone that implements them lands. Flip both sides in the same
// commit that changes the behavior — never delete a characterization
// silently (idle task book §3.9).

import test from 'node:test';
import assert from 'node:assert/strict';
import { computePendingBatch } from '../src/modules/memory-summary.mjs';
import { buildBaseMessages } from '../src/composables/send-pipeline/message-assembly.mjs';
import { rangesFromTurns } from '../src/modules/context-window.mjs';

// --- fixture ---------------------------------------------------------------

const KEEP_FLOORS = 16; // app default (floors)
const BATCH_SIZE = 12;  // app default (turns per digest batch)
const TOTAL_TURNS = 60;

const userText = (n) => `（第${n}轮）用户说：我们往城南走走吧，听说那边新开了一家店，人不多。`;
const aiText = (n) => `（第${n}轮）角色答：好啊，正好我也想去看看那家店的招牌菜，顺便散散步。`;

// Two floors per turn: floor f belongs to turn ceil(f/2).
const turnOfFloor = (floor) => Math.ceil(floor / 2);

// Sequential pairing snapshot: turn t owns message indexes [2(t-1), 2t-1].
// Matches buildConversationTurnSnapshot's output shape for this strict
// two-floors-per-turn fixture (no system messages, no merged turns).
const snapshotStub = (messages) => {
    const turns = [];
    let pendingUser = null;
    messages.forEach((message, index) => {
        if (pendingUser === null && message.role === 'user') {
            pendingUser = index;
            return;
        }
        if (pendingUser !== null && message.role === 'assistant') {
            turns.push({
                turn: turns.length + 1,
                messageIndexes: [pendingUser, index],
                sourceIndexes: [pendingUser, index]
            });
            pendingUser = null;
        }
    });
    return { turns };
};

const EMPTY_GROUPS = {
    system_top: [], global_note: [], before_char: [], after_char: [],
    user_top: [], assistant_top: [], at_depth: []
};

function unionCovered(batches) {
    const set = new Set();
    batches.filter((b) => b.status === 'done').forEach((b) => {
        for (let t = b.fromTurn; t <= b.toTurn; t++) set.add(t);
    });
    return set;
}

// One replay = 60 sends. Per request: assemble first (digests from earlier
// reconciles are visible), then run the reconcile (a digest lands for n+1).
function runReplay({ totalTurns = TOTAL_TURNS, keepFloors = KEEP_FLOORS, batchSize = BATCH_SIZE } = {}) {
    const chat = [];
    const doneBatches = [];
    const requests = [];
    let summaries = null; // the folded projection: null until the first digest lands

    for (let n = 1; n <= totalTurns; n++) {
        chat.push({ id: `u${n}`, role: 'user', content: userText(n) });
        chat.push({ id: `a${n}`, role: 'assistant', content: aiText(n) });

        const { messages: assembled } = buildBaseMessages({
            wiGroups: EMPTY_GROUPS,
            presets: { value: [] },
            presetGroups: { value: [] },
            normalizePreset: (p) => p,
            currentCharacter: { value: { name: '测试角色', first_mes: '', mes_example: '' } },
            chatHistory: { value: chat },
            user: { name: '测试用户' },
            buildUserInfoPrompt: () => '',
            getCurrentCharacterPrompt: () => '角色卡描述文本',
            buildActiveToolSystemPrompt: () => '',
            buildUiTemplateContextSystemPrompt: () => '',
            memorySettings: { enabled: true, keepFloors },
            memorySummaries: { value: summaries },
            buildMemoryContextForPrompt: () => (summaries ? '【记忆】已总结历史批次的摘要文本' : ''),
            buildConversationTurnSnapshot: snapshotStub,
            // Steward A2 wiring, mirrored from app.mjs: the coverage known at
            // request time (batches done before this send's reconcile run).
            getCoveredTurnRanges: () => rangesFromTurns(unionCovered(doneBatches)),
            // Unlimited token budget: isolate the keepFloors rule from the
            // budget backstop (the backstop keeps its own behavior).
            getContextTokenBudget: () => 0,
            estimateMessagesTokens: () => 0,
            estimateTokens: () => 1,
            MIN_CONTEXT_FLOORS: 6,
            postprocessedChatHistory: chat,
            stripUiTemplateContextInjection: (x) => x,
            stripUiTemplateUpdateBlock: (x) => x,
            stripDisabledImageGenContext: (x) => x,
            stripMemoryCitations: (x) => x
        });

        const history = assembled.filter((m) => m.role === 'user' || m.role === 'assistant');
        const floors = history.map((m) => m._contextFloor).filter(Number.isFinite);
        const visibleTurns = [...new Set(floors.map(turnOfFloor))];
        const skeletonText = assembled.find((m) => m._contextSkeleton)?.content || '';

        // Coverage as known at request time (batches done before this send's
        // reconcile run).
        const covered = unionCovered(doneBatches);

        // The reconcile after send n. Steward A1: the scheduler receives the
        // real window-turn count (mirror of buildMemoryLiveSnapshot) instead
        // of reinterpreting keepFloors as turns.
        let landed = 0;
        const windowTurns = (() => {
            const candidateCount = Math.max(0, chat.length - keepFloors);
            let count = 0;
            for (let t = 1; t <= n; t++) {
                if (2 * t - 1 < candidateCount) count += 1; else break;
            }
            return count;
        })();
        let pending = computePendingBatch(doneBatches, n, { keepFloors, batchSize, windowTurns });
        while (pending) {
            doneBatches.push({ ...pending, status: 'done' });
            landed += 1;
            summaries = { short: '近期摘要文本', long: '' };
            pending = computePendingBatch(doneBatches, n, { keepFloors, batchSize });
        }

        requests.push({ n, floors, visibleTurns, covered, landed, skeletonText });
    }
    return requests;
}

// --- metrics ---------------------------------------------------------------

function blindSet(request) {
    const visible = new Set(request.visibleTurns);
    const blind = [];
    for (let t = 1; t <= request.n; t++) {
        if (!visible.has(t) && !request.covered.has(t)) blind.push(t);
    }
    return blind;
}
const blindCount = (request) => blindSet(request).length;
const blindRange = (request) => {
    const blind = blindSet(request);
    return blind.length ? [blind[0], blind[blind.length - 1]] : null;
};

// First request whose history is NOT a prefix-extension of the previous one.
// The pair (n, n+1) is exempt when a digest landed at step n (after send n):
// compression activating with fresh coverage may regroup legally.
function findAppendOnlyViolation(requests) {
    for (let i = 1; i < requests.length; i++) {
        const prev = requests[i - 1];
        const cur = requests[i];
        if (prev.landed > 0) continue;
        const p = prev.floors;
        const c = cur.floors;
        if (c.length < p.length || p.some((f, k) => c[k] !== f)) return cur.n;
    }
    return null;
}

// --- characterization (steward behavior after M1; updated in the M1 commit) -

test('steward characterization: no blind turns before the first digest lands', () => {
    const requests = runReplay();
    for (const r of requests.slice(0, 20)) {
        assert.equal(blindCount(r), 0, `request ${r.n} should have no blind turns`);
    }
});

test('steward characterization: compression only activates once a digest is visible', () => {
    const requests = runReplay();
    for (const r of requests.slice(0, 20)) {
        assert.equal(r.floors.length, 2 * r.n, `request ${r.n} should carry the full history`);
    }
});

test('steward characterization: fail-open keeps uncovered turns verbatim (request 29 starts at turn 13)', () => {
    const requests = runReplay();
    const r29 = requests[28];
    // Window 22-29 + held 13-21 stay verbatim; covered 1-12 are digest-only.
    assert.equal(turnOfFloor(r29.floors[0]), 13);
    assert.equal(r29.floors.length, 34); // turns 13-29, two floors each
    assert.equal(blindCount(r29), 0);
});

// --- accounting (structural invariants that must hold before AND after) ----

test('replay accounting: no duplicate floors, contiguous visible turns, no turn in two states', () => {
    const requests = runReplay();
    for (const r of requests) {
        assert.equal(new Set(r.floors).size, r.floors.length, `request ${r.n}: duplicate floors`);
        const vs = [...r.visibleTurns].sort((a, b) => a - b);
        for (let k = 1; k < vs.length; k++) {
            assert.equal(vs[k], vs[k - 1] + 1, `request ${r.n}: visible turns punched a hole at ${vs[k - 1]}`);
        }
        const visible = new Set(r.visibleTurns);
        for (let t = 1; t <= r.n; t++) {
            // At most one state: a turn may never be both visible and covered.
            // (Blind turns sit in zero states — the M1 target below closes it.)
            const states = (visible.has(t) ? 1 : 0) + (r.covered.has(t) ? 1 : 0);
            assert.ok(states <= 1, `request ${r.n} turn ${t} is in ${states} states`);
        }
    }
});

// --- milestone exit gates (M1 landed: the gates below must stay green) ------

test('replay target (M1): zero blind turns at every request', () => {
    const requests = runReplay();
    for (const r of requests) {
        assert.equal(blindCount(r), 0, `request ${r.n} blinds turns ${blindRange(r)}`);
    }
});

test('replay target (M1): history is append-only between digest landings', () => {
    const requests = runReplay();
    assert.equal(findAppendOnlyViolation(requests), null);
});

test('replay target (M1): the first digest is visible at request 21', () => {
    const requests = runReplay();
    const firstCovered = requests.find((r) => r.covered.size > 0);
    assert.equal(firstCovered.n, 21);
});

// --- milestone exit gates (M2) ----------------------------------------------

test('replay target (M2): covered turns inside the skeleton window stay reachable as gists', () => {
    const requests = runReplay();
    const r60 = requests[59];
    // Covered 1-48; the skeleton recency window (30 turns) pins to the
    // covered upper bound, so gists cover exactly 19-48 — turn 18 and older
    // stay digest-only.
    assert.ok(r60.skeletonText.includes('第19轮'), 'skeleton starts at the window edge');
    assert.ok(r60.skeletonText.includes('第48轮'), 'skeleton ends at the newest covered turn');
    assert.ok(!r60.skeletonText.includes('第18轮'), 'turns outside the recency window stay digest-only');
    const gistTurns = [...r60.skeletonText.matchAll(/^ {2}- 第(\d+)轮：/gm)].map(m => Number(m[1]));
    assert.equal(gistTurns.length, 30);
    // No skeleton before digests exist, and no double representation: gist
    // turns are never also verbatim.
    for (const r of requests.slice(0, 20)) assert.equal(r.skeletonText, '');
    const verbatim = new Set(r60.visibleTurns);
    gistTurns.forEach(t => assert.ok(!verbatim.has(t), `turn ${t} is both skeleton and verbatim`));
});

test('replay target (M2): the skeleton block is byte-identical within a digest batch', () => {
    const requests = runReplay();
    // Prefix-cache rule: between two landings the skeleton block must not
    // move a byte — its window is pinned to the covered upper bound, not the
    // live turn count.
    for (let i = 1; i < requests.length; i++) {
        const prev = requests[i - 1];
        const cur = requests[i];
        // A landing at step n (prev.landed) shifts the skeleton window at
        // request n+1 — that regroup is legal.
        if (prev.landed > 0 || (!prev.skeletonText && !cur.skeletonText)) continue;
        assert.equal(cur.skeletonText, prev.skeletonText, `request ${cur.n}: skeleton block drifted inside a batch`);
    }
});

test('replay target (M2): a fact inside the skeleton window is reachable at request time', () => {
    const requests = runReplay();
    const r60 = requests[59];
    // The middle-distance band (d11-20/d21-40) rides the skeleton, not the
    // digest: its source text is back in the request.
    assert.ok(r60.skeletonText.length > 0);
    assert.ok(r60.skeletonText.includes('第46轮'), 'the d14 turn has a gist');
    assert.ok(r60.skeletonText.includes('第35轮'), 'the d25 turn has a gist');
});
