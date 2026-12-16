// world-info-scan — send-pipeline stage: the per-generation world info scan.
//
// Owns trigger matching (key / regex, probability rolls), the P4 budget
// selection, position grouping, the zero-plaintext trigger summary (activity
// journal behavior event) and the trigger-floor lookup used by the context
// viewer.
//
// Extracted verbatim from useMessageSender.generateResponseCore (audit
// 2026-11-27 #7: split the 1.5k-line function into stage modules with the
// external composable surface unchanged). One instance per generation —
// never shared across sends, because the probability rolls and the scan
// cache are keyed to a fixed history snapshot.
//
// Console output in this file is metadata-only by contract
// (tests/send-pipeline-console-privacy-contract.test.mjs scans it); the
// per-request trigger log lives in the activity journal since batch A3
// (2026-12-05) — only entry counts travel, never names or keys.

import { createWorldInfoScanCache } from '../../modules/world-info-cache.mjs';
import {
    WI_STICKY_DEFAULT_TURNS,
    WI_STICKY_MAX_TURNS,
    noteWorldInfoSticky,
    peekWorldInfoSticky
} from '../../modules/world-info-sticky.mjs';

const toNonNegativeNumber = (value, fallback = 0) => {
    const number = Number(value);
    return Number.isFinite(number) ? Math.max(0, number) : fallback;
};

// Steward M3: recursive scanning depth — default 1 wave, hard-capped at 4
// (0 = off). `worldInfoSettings.recursionDepth` is the only control; each
// wave scans the content of entries newly triggered by the previous wave.
export const WI_RECURSION_DEFAULT_DEPTH = 1;
export const WI_RECURSION_MAX_DEPTH = 4;

// Title segmentation for the steward M3 title trigger: separators split the
// display title (「咖啡店店长 · 林默」) into candidate name segments; 1-char
// leftovers are noise and never trigger.
const WI_TITLE_SEGMENT_SEPARATOR = /[·・••,，、|｜/／\-—－\s]+/;
const titleSegments = (raw) => String(raw || '')
    .split(WI_TITLE_SEGMENT_SEPARATOR)
    .map(s => s.trim())
    .filter(s => s.length >= 2);

export function buildWorldInfoScan({
    entries,
    worldInfoSettings,
    postprocessedChatContents,
    // Steward M3: the RAW chat history array (not the postprocessed copy) —
    // its identity keys the sticky registry across generations of one chat.
    stickyHistory,
    getWorldInfoTokenBudget,
    estimateTokens,
    requestDiagnostic
}) {
    // One cache per generation: the history snapshot is fixed here, so
    // repeated depths / keys / patterns can be reused instead of
    // rebuilt for every entry.
    const worldInfoScanCache = createWorldInfoScanCache();

    const evaluatedProbability = new Map(); // Store rolled probabilities to prevent re-rolls

    const worldInfoKeyMatchesText = (entry, key, text) => {
        const rawKey = String(key || '').trim();
        const rawText = String(text || '');
        if (!rawKey || !rawText) return false;

        if (entry.useRegex) {
            const compiled = worldInfoScanCache.regex(rawKey);
            if (!compiled) {
                console.warn(`Invalid world info regex: ${rawKey}`);
                return false;
            }
            return compiled.test(rawText);
        }

        return worldInfoScanCache.lower(rawText).includes(worldInfoScanCache.lower(rawKey));
    };

    const passesWorldInfoProbability = (entry) => {
        const probability = Math.min(100, toNonNegativeNumber(entry.probability, 100));
        if (entry.useProbability !== false && probability < 100) {
            if (!evaluatedProbability.has(entry)) {
                evaluatedProbability.set(entry, probability > 0 && (Math.random() * 100) < probability);
            }
            return !!evaluatedProbability.get(entry);
        }
        return true;
    };

    // Helper function to check a single entry against a text block
    const checkEntryTrigger = (entry, text) => {
        // Probability Check (do this early, rolled once per entry per generation)
        if (!passesWorldInfoProbability(entry)) return { triggered: false };

        let primaryMatches = 0;
        let matchedKeys = [];

        const checkKeys = (keys) => {
            let matchCount = 0;
            if (!keys || keys.length === 0 || keys.every(k => !k)) return 0;

            keys.forEach(key => {
                const rawKey = String(key || '').trim();
                if (!rawKey) return;
                if (worldInfoKeyMatchesText(entry, rawKey, text)) {
                    matchCount++;
                    if (!matchedKeys.includes(rawKey)) matchedKeys.push(rawKey);
                }
            });
            return matchCount;
        };

        primaryMatches = checkKeys(entry.keys);

        // Steward M3: title trigger — an entry's comment (its display title,
        // e.g. 「咖啡店店长 · 林默」) counts as one implicit key, so a user
        // naming the subject pulls the entry even when the keys don't cover
        // the name. The title splits on separators and ANY segment (2+ chars)
        // can trigger — the user says 林默, not the full title. Segments are
        // matched as plain substrings even for regex entries: a title is
        // prose, not a pattern. The hit is tracked separately from
        // matchedKeys so the floor-lookup never compiles a title as regex
        // and the viewer can label it 标题:.
        let titleMatched = false;
        titleSegments(entry.comment).forEach((segment) => {
            if (matchedKeys.some(k => worldInfoScanCache.lower(k) === worldInfoScanCache.lower(segment))) return; // scored as a key already
            if (worldInfoScanCache.lower(text).includes(worldInfoScanCache.lower(segment))) titleMatched = true;
        });
        if (titleMatched) primaryMatches += 1;

        if (primaryMatches === 0) return { triggered: false };

        return { triggered: true, score: primaryMatches, matchedKeys, titleMatched };
    };

    let triggeredEntries = new Map(); // Use Map to store entries and their scores

    // 1. Initial Scan (Chat History)
    entries.forEach(entry => {
        if (entry.constant) {
            triggeredEntries.set(entry, { score: Infinity, matchedKeys: ['常驻 (Constant)'] }); // Constants get highest score
            return;
        }

        const rawScanDepth = toNonNegativeNumber(entry.scanDepth ?? worldInfoSettings.scanDepth, 0);
        const maxScanDepth = toNonNegativeNumber(worldInfoSettings.maxDepth, 0);
        const entryScanDepth = maxScanDepth > 0 ? Math.min(rawScanDepth, maxScanDepth) : rawScanDepth;
        // Steward M3: keyless entries with a title can still trigger (title
        // matching), so the title presence joins the guard.
        const hasKeys = entry.keys && entry.keys.length > 0;
        const hasTitle = titleSegments(entry.comment).length > 0;
        if (entryScanDepth === 0 || (!hasKeys && !hasTitle)) return;

        const scanText = worldInfoScanCache.scanText(entryScanDepth, postprocessedChatContents);

        const result = checkEntryTrigger(entry, scanText);
        if (result.triggered) {
            triggeredEntries.set(entry, { score: result.score, matchedKeys: result.matchedKeys, titleMatched: result.titleMatched });
        }
    });
    // Steward M3: sticky retention. Real triggers (this generation) refresh
    // the grace window; entries still inside a window from an earlier
    // generation rejoin the triggered set WITHOUT re-rolling probability —
    // the roll already happened when the entry first earned its place. The
    // turn count is the number of user messages: stable under regeneration
    // (a swipe does not add user turns), advanced by every new one.
    const stickyTurnCount = Array.isArray(stickyHistory)
        ? stickyHistory.filter(m => m && m.role === 'user').length
        : 0;
    const resolveStickyTurns = (entry) => Math.min(
        WI_STICKY_MAX_TURNS,
        toNonNegativeNumber(entry.stickyTurns ?? worldInfoSettings.stickyTurns, WI_STICKY_DEFAULT_TURNS)
    );
    triggeredEntries.forEach((data, entry) => {
        if (entry.constant) return; // constants never leave, no window to keep
        const stickyTurns = resolveStickyTurns(entry);
        if (stickyTurns > 0) noteWorldInfoSticky(stickyHistory, entry, stickyTurnCount + stickyTurns);
    });
    entries.forEach((entry) => {
        if (triggeredEntries.has(entry)) return;
        const untilTurn = peekWorldInfoSticky(stickyHistory, entry);
        if (untilTurn !== undefined && untilTurn >= stickyTurnCount) {
            triggeredEntries.set(entry, { score: 0, matchedKeys: [], sticky: true });
        }
    });

    // Steward M3: recursive scanning, aligned with the tavern behavior the
    // maintainer approved. The content of every triggered entry joins the
    // scan text wave by wave; entries matching there trigger in turn, up to
    // `worldInfoSettings.recursionDepth` waves (0 = off). Anti-loop: the
    // visited set lets any entry trigger at most ONCE per generation, so
    // even mutual/self references terminate; each wave only scans newly
    // triggered content (already-scanned content can't add new entries).
    // Probability rolls apply as usual. Recursion hits deliberately do NOT
    // open sticky windows: their relevance is second-hand (pulled by another
    // entry's content), and letting them refresh would let mutually
    // referencing entries keep each other alive forever — the per-generation
    // anti-loop cannot see that cross-generation cycle. Only direct chat
    // hits earn/refresh sticky, so an untouched cascade always expires with
    // the windows it grew from.
    const recursionDepth = Math.min(
        WI_RECURSION_MAX_DEPTH,
        toNonNegativeNumber(worldInfoSettings.recursionDepth, WI_RECURSION_DEFAULT_DEPTH)
    );
    if (recursionDepth > 0) {
        const visited = new Set(triggeredEntries.keys());
        let wave = [...visited];
        for (let depth = 1; depth <= recursionDepth && wave.length > 0; depth++) {
            const waveText = wave.map(entry => String(entry.content || '')).join('\n');
            const nextWave = [];
            entries.forEach((entry) => {
                if (visited.has(entry)) return;
                const result = checkEntryTrigger(entry, waveText);
                if (!result.triggered) return;
                visited.add(entry);
                triggeredEntries.set(entry, { score: result.score, matchedKeys: result.matchedKeys, titleMatched: result.titleMatched, recursionDepth: depth });
                nextWave.push(entry);
            });
            wave = nextWave;
        }
    }

    let finalEntries = Array.from(triggeredEntries.keys());

    // Sort by constant, then order
    finalEntries.sort((a, b) => {
        if (a.constant && !b.constant) return -1;
        if (!a.constant && b.constant) return 1;
        // Sort descending by order for budget priority (higher order = more important/inserted later = kept if budget tight?)
        // Docs: "Then entries with higher order numbers." implying they are prioritized after constants.
        return (b.order || 0) - (a.order || 0);
    });

    // P4 世界书预算治理：先与角色卡去重，再按 token 预算裁剪。
    // 2026-12-11 (context audit P0-2, maintainer ruling): triggered entries
    // now outrank constants — a keyword entry the user just invoked is the
    // scene the model must see, while constants are background that can fill
    // the leftover budget. Guarantee stays: the top constant and the top
    // triggered entry always survive, so a tight budget can never drop every
    // entry of either kind. Entries cut by the budget are returned as
    // droppedEntries so the context viewer can show the cut instead of
    // letting lorebook content vanish silently.
    const worldInfoBudgetTokens = getWorldInfoTokenBudget();
    const dedupedEntries = [];
    finalEntries.forEach(entry => {
        const text = String(entry.content || '').trim();
        if (!text) return;
        dedupedEntries.push(entry);
    });

    let budgetedEntries = dedupedEntries;
    let droppedEntries = [];
    if (worldInfoBudgetTokens > 0 && dedupedEntries.length > 0) {
        // finalEntries is sorted constants-first then order-desc, so each
        // filter below keeps its own order-desc priority.
        const constantPool = dedupedEntries.filter(e => e.constant);
        const triggeredPool = dedupedEntries.filter(e => !e.constant);
        const forced = [];
        [triggeredPool[0], constantPool[0]].forEach(entry => {
            if (entry && !forced.includes(entry)) forced.push(entry);
        });
        const selected = [];
        let used = 0;
        forced.forEach(entry => {
            selected.push(entry);
            used += estimateTokens(entry.content || '');
        });
        [...triggeredPool, ...constantPool].forEach(entry => {
            if (selected.includes(entry)) return;
            const tokens = estimateTokens(entry.content || '');
            if (used + tokens <= worldInfoBudgetTokens) {
                selected.push(entry);
                used += tokens;
            }
        });
        budgetedEntries = selected;
        droppedEntries = dedupedEntries.filter(entry => !selected.includes(entry));
    }

    // --- Output trigger summary (activity journal, zero plaintext) ---
    // Batch A3 (2026-12-05): the old console trigger log (entry names,
    // positions, matched keys) is gone — the WebView console is remotely
    // debuggable, so only counts travel on the generation's journal record,
    // mirroring the memory_recall behavior event in useMessageSender.
    requestDiagnostic?.behavior?.({
        name: 'world_info_scan',
        result: 'ok',
        meta: {
            triggered: String(dedupedEntries.length),
            kept: String(budgetedEntries.length),
            dropped: String(droppedEntries.length)
        }
    });

    // 5. Group by Position
    const wiGroups = {
        system_top: [], global_note: [], before_char: [], after_char: [],
        user_top: [], assistant_top: [], at_depth: []
    };

    budgetedEntries.forEach(entry => {
        const pos = entry.position || 'at_depth';
        if (Object.prototype.hasOwnProperty.call(wiGroups, pos)) {
            wiGroups[pos].push(entry);
        } else {
            wiGroups.at_depth.push(entry);
        }
    });

    // Fix: Sort entries within each group by Order (Ascending)
    Object.keys(wiGroups).forEach(key => {
        wiGroups[key].sort((a, b) => (a.order || 0) - (b.order || 0));
    });

    // Pre-calculate trigger keyword floors (only within actual scan depth range).
    // Runs after the messages are injected: it only reads the fixed history
    // snapshot plus this stage's own scan results.
    const buildFloorInfo = ({ postprocessedChatHistory }) => {
        const floorInfo = new Map();
        const scanDepthForDisplay = toNonNegativeNumber(worldInfoSettings.scanDepth, 2);
        const maxScanDepthForDisplay = toNonNegativeNumber(worldInfoSettings.maxDepth, 0);

        triggeredEntries.forEach((data, entry) => {
            if (!data.matchedKeys) return;
            const rawEntryScanDepth = toNonNegativeNumber(entry.scanDepth ?? scanDepthForDisplay, 0);
            const entryScanDepth = maxScanDepthForDisplay > 0 ? Math.min(rawEntryScanDepth, maxScanDepthForDisplay) : rawEntryScanDepth;
            const entryStart = Math.max(0, postprocessedChatHistory.length - entryScanDepth);

            data.matchedKeys.forEach(k => {
                if (k === '常驻 (Constant)') return;

                for (let i = entryStart; i < postprocessedChatHistory.length; i++) {
                    const text = postprocessedChatHistory[i].content;
                    if (worldInfoKeyMatchesText(entry, k, text)) {
                        if (!floorInfo.has(k)) floorInfo.set(k, new Set());
                        floorInfo.get(k).add(i + 1);
                    }
                }
            });
        });
        return floorInfo;
    };

    const getWorldInfoTriggerText = (entry, floorInfo) => {
        const entryData = triggeredEntries.get(entry);
        if (entryData?.sticky && (!entryData.matchedKeys || entryData.matchedKeys.length === 0) && !entryData.titleMatched) return '粘性保留';
        if (!entryData || (!entryData.matchedKeys && !entryData.titleMatched)) return '关联触发';

        const parts = [];
        if (entryData.titleMatched) parts.push(`标题:${String(entry.comment || '').trim()}`);
        (entryData.matchedKeys || []).forEach(k => {
            if (k === '常驻 (Constant)') return;
            const floors = floorInfo.get(k);
            if (floors && floors.size > 0) {
                parts.push(`${k} (${Array.from(floors).map(f => 'F' + f).join(', ')})`);
            } else {
                parts.push(k);
            }
        });
        return parts.join(', ');
    };

    return {
        worldInfoScanCache,
        triggeredEntries,
        budgetedEntries,
        droppedEntries,
        wiGroups,
        buildFloorInfo,
        getWorldInfoTriggerText
    };
}
