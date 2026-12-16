// story-skeleton — one-line gist per recently-evicted turn (steward M2).
//
// Between the verbatim window and the batch digests sits a representation gap:
// a turn leaves the window the moment a digest covers it (steward A2), and the
// digest text is a ~200-char batch summary — too coarse to carry what actually
// happened turn by turn. The skeleton closes that gap mechanically: for the
// covered turns inside a bounded recency window it emits ONE line per turn
// (the user's own words + the reply's first and last sentence), truncated at
// fixed char caps. No model call, deterministic, cheap — and the block is
// explicitly a recap, not current dialogue.
//
// Modes exist for the M2 shape comparison (idle task book: 整轮原文 / 首尾句 /
// 首尾句+用户原话); the shipped default is 'ends-user' per plan v2 rule 3.
//
// Contract locks: tests/story-skeleton-contract.test.mjs.
// Replay gate: tests/context-steward-replay.test.mjs (M2).

export const SKELETON_WINDOW_TURNS = 30; // 标准-档初值；省/详尽档位在 M5 接管
export const SKELETON_USER_CHARS = 60;
export const SKELETON_END_CHARS = 48;

const clip = (text, max) => {
    const value = String(text || '').replace(/\s+/g, ' ').trim();
    if (!value) return '';
    return value.length <= max ? value : `${value.slice(0, max - 1).trimEnd()}…`;
};

const firstSentence = (text) => {
    const value = String(text || '').replace(/\s+/g, ' ').trim();
    if (!value) return '';
    const match = value.match(/^.{1,80}?(?:[。！？!?…]|$)/);
    return match ? match[0] : value.slice(0, 80);
};

const lastSentence = (text) => {
    const value = String(text || '').replace(/\s+/g, ' ').trim();
    if (!value) return '';
    const matches = value.match(/[^。！？!?…]*[。！？!?…]|[^。！？!?…]+$/g) || [];
    return (matches[matches.length - 1] || '').trim();
};

/**
 * Build the injectable skeleton block.
 *
 * @param {object} p
 * @param {Array<{turn:number, userText:string, assistantText:string}>} p.turns
 *   Covered turns (any order; emitted in turn order).
 * @param {'ends-user'|'ends'|'full'} [p.mode]
 * @returns {string} The wrapped block, or '' when there is nothing to show.
 */
export function buildSkeletonBlock({ turns = [], mode = 'ends-user' } = {}) {
    const list = (Array.isArray(turns) ? turns : [])
        .filter(t => Number.isFinite(Number(t.turn)) && Number(t.turn) >= 1)
        .sort((a, b) => a.turn - b.turn);
    if (list.length === 0) return '';
    const lines = list.map(item => {
        const user = clip(item.userText, SKELETON_USER_CHARS);
        const reply = String(item.assistantText || '').trim();
        if (mode === 'full') {
            return `- 第${item.turn}轮：${clip(user, SKELETON_USER_CHARS)}｜${clip(reply, SKELETON_END_CHARS * 2)}`;
        }
        if (mode === 'ends') {
            const head = clip(firstSentence(reply), SKELETON_END_CHARS);
            const tail = clip(lastSentence(reply), SKELETON_END_CHARS);
            return `- 第${item.turn}轮：${head}……${tail}`;
        }
        const head = clip(firstSentence(reply), SKELETON_END_CHARS);
        const tail = clip(lastSentence(reply), SKELETON_END_CHARS);
        const userPart = user ? `用户说过「${user}」；` : '';
        return `- 第${item.turn}轮：${userPart}回应${head}……${tail}`;
    });
    return [
        '<story_skeleton>',
        '  <description>以下是更早剧情的逐轮梗概（非当前场景，仅供回顾；文风以系统预设为准，不要模仿这里的格式）。</description>',
        ...lines.map(line => `  ${line}`),
        '</story_skeleton>'
    ].join('\n');
}
