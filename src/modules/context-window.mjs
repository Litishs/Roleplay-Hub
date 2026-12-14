// context-window — pure turn selection for the request window (steward M1 A2).
//
// Before the steward, the assembler kept the last `keepFloors` floors once any
// summary existed and dropped everything older, whether or not a digest
// covered it — the uncovered gap was the blind band (plan v2 F3, replay bench
// request 29+). The steward rule is covered-first eviction: a turn may only
// leave the verbatim window when a completed digest covers it; uncovered turns
// stay verbatim (fail open), so the request may grow but the story never
// silently disappears. The token budget backstop in message-assembly still
// cuts oldest floors as the last resort under budget pressure.
//
// Zone of a turn:
//   'window'  — inside the retention window (any floor at or past the cut)
//   'covered' — outside the window AND covered by a completed digest; the
//               turn is represented by the memory digest block instead
//   'held'    — outside the window, NOT covered; kept verbatim (fail open)
//
// Contract locks: tests/context-window-contract.test.mjs.
// Replay gates: tests/context-steward-replay.test.mjs (M1 targets).

const coveredAt = (ranges, turn) => ranges.some((r) => turn >= r.fromTurn && turn <= r.toTurn);

/**
 * Select the zone of every story turn for one request.
 *
 * @param {object} p
 * @param {number} p.totalFloors - message count of the postprocessed history.
 * @param {number} p.keepFloors - retention window in floors (app setting).
 * @param {number[][]} p.turnFloors - turnFloors[t-1] = the turn's message
 *   indexes (0-based) into the same history, from the turn snapshot.
 * @param {Array<{fromTurn:number,toTurn:number}>} p.coveredRanges - turns a
 *   completed digest represents. Same source the reconcile schedules against
 *   (memory-ledger.projectCoveredRanges) so injection and scheduling can
 *   never disagree.
 * @returns {{ zones: Map<number, string>, counts: { window: number, covered: number, held: number } }}
 */
export function selectContextTurns({ totalFloors, keepFloors, turnFloors, coveredRanges = [] }) {
    const floors = Math.max(0, Math.floor(Number(totalFloors) || 0));
    const keep = Math.max(0, Math.floor(Number(keepFloors) || 0));
    const candidateCount = Math.max(0, floors - keep);
    const zones = new Map();
    const counts = { window: 0, covered: 0, held: 0 };
    (Array.isArray(turnFloors) ? turnFloors : []).forEach((indexes, i) => {
        const turn = i + 1;
        const list = Array.isArray(indexes) ? indexes : [];
        // Mirror the assembler's removable rule: a turn leaves the window only
        // when ALL of its floors sit below the cut; a turn straddling the cut
        // stays (its tail floor is still inside the retention window).
        const inWindow = list.length === 0 || list.some((index) => index >= candidateCount);
        let zone;
        if (inWindow) zone = 'window';
        else if (coveredAt(coveredRanges, turn)) zone = 'covered';
        else zone = 'held';
        zones.set(turn, zone);
        counts[zone] += 1;
    });
    return { zones, counts };
}

/** Contiguous [fromTurn,toTurn] ranges from a set of covered turn numbers. */
export function rangesFromTurns(turns) {
    const sorted = [...turns].sort((a, b) => a - b);
    const ranges = [];
    for (const turn of sorted) {
        const last = ranges[ranges.length - 1];
        if (last && turn === last.toTurn + 1) last.toTurn = turn;
        else ranges.push({ fromTurn: turn, toTurn: turn });
    }
    return ranges;
}
