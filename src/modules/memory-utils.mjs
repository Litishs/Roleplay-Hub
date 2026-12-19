// memory-utils.mjs — pure helpers extracted from app.mjs (Phase 2.3).

import { FACT_KIND_CHARACTER, FACT_KIND_PLOT } from './memory-ledger.mjs';

// ---- Extracted from app.mjs setup() (Phase 2.3 utility extraction) ----

/**
 * Number of code points in a text (astral characters such as emoji count as
 * one, unlike String.length).
 *
 * @param {unknown} text Coerced with String(); a falsy value counts as 0.
 * @returns {number}
 */
export const getTimelineCharCount = (text) => Array.from(String(text || '')).length;

/**
 * A memory fact as the older timeline UI shapes it, keyed by `kind`. Not the
 * same shape as the ledger's own rows (see MemoryFact below): this is the
 * per-kind display record. Every field is optional because each kind reads a
 * different subset and the function tolerates missing ones.
 *
 * @typedef {Object} TimelineMemoryFact
 * @property {'entity'|'relation'|'event'|'state'|'plot'|'quote'|'arc'|'audit'|'meta'|string} kind
 * @property {string} [name] entity
 * @property {string} [from] relation
 * @property {string} [to] relation
 * @property {string} [relKind] relation
 * @property {number|string} [sourceTurn] event
 * @property {string} [summary] event, plot
 * @property {string} [subject] state
 * @property {string} [aspect] state
 * @property {string} [value] state
 * @property {string} [speaker] quote
 * @property {string} [text] quote
 * @property {number|string} [startTurn] arc
 * @property {number|string} [endTurn] arc
 * @property {string} [action] audit
 */

/**
 * One-line preview of a fact, in the wording its kind calls for.
 *
 * @param {TimelineMemoryFact|null|undefined} fact
 * @returns {string} Empty for a missing fact or an unknown kind.
 */
export const factPreviewText = (fact) => {
            if (!fact) return '';
            switch (fact.kind) {
                case 'entity':
                    return String(fact.name || '');
                case 'relation':
                    return `${fact.from || ''} → ${fact.relKind || fact.kind || ''} → ${fact.to || ''}`;
                case 'event':
                    return `[第${fact.sourceTurn || '?'}轮] ${String(fact.summary || '')}`;
                case 'state':
                    return `${fact.subject || ''}·${fact.aspect || ''}：${String(fact.value || '')}`;
                case 'plot':
                    return String(fact.summary || '');
                case 'quote':
                    return `${fact.speaker || ''}：「${String(fact.text || '')}」`;
                case 'arc':
                    return `第${fact.startTurn || '?'}-${fact.endTurn || '?'}轮剧情弧`;
                case 'audit':
                    return `审计:${String(fact.action || '')}`;
                case 'meta':
                    return '元数据';
                default:
                    return '';
            }
        };

/**
 * Pulls search terms out of a query: lower-cased latin/number tokens and
 * Han n-grams of 1 to 4 characters, longest grams first, stop words dropped.
 *
 * @param {unknown} text Coerced with String(); a falsy value yields no terms.
 * @returns {string[]} De-duplicated, at most 60 terms.
 */
export const extractVectorQueryTerms = (text) => {
            const normalized = String(text || '')
                .replace(/[^\p{Script=Han}A-Za-z0-9_]+/gu, ' ')
                .trim();
            if (!normalized) return [];

            const stopTerms = new Set([
                '是不是', '有没有', '为什么', '怎么样', '怎么办', '什么', '这个', '那个',
                '还是', '还在', '还会', '了吗', '吗', '呢', '啊', '吧', '的', '了', '我', '你', '她', '他'
            ]);
            // Terms are grouped by n-gram size and capped per group. A plain
            // "longest 20" cut dropped every 2-gram on longer CJK runs (a
            // 16-char run alone yields 13 4-grams + 14 3-grams), so a query
            // like "查雪夜的线索" could no longer match the distilled digest
            // that says 雪夜 — recall silently returned nothing. Bigrams are
            // the workhorses on distilled text; longer grams add precision.
            /** @type {Map<number, Set<string>>} */
            const groups = new Map();
            /**
             * @param {string} term
             * @param {number} size
             */
            const addTerm = (term, size) => {
                if (!term || stopTerms.has(term)) return;
                if (!groups.has(size)) groups.set(size, new Set());
                groups.get(size).add(term);
            };
            const PER_GROUP_LIMIT = 24;
            const TOTAL_LIMIT = 60;

            normalized.split(/\s+/).filter(Boolean).forEach(part => {
                if (/^[A-Za-z0-9_]{2,}$/.test(part)) {
                    addTerm(part.toLowerCase(), 9);
                    return;
                }

                const han = part.replace(/[^\p{Script=Han}]/gu, '');
                if (han.length >= 2) {
                    for (let size = Math.min(4, han.length); size >= 2; size--) {
                        for (let i = 0; i <= han.length - size; i++) {
                            addTerm(han.slice(i, i + size), size);
                        }
                    }
                } else if (han.length === 1) {
                    addTerm(han, 1);
                }
            });

            // Filled inside a callback, where the element type cannot be
            // inferred from the pushes.
            /** @type {string[]} */
            const ordered = [];
            [9, 4, 3, 2, 1].forEach(size => {
                const group = groups.get(size);
                if (!group) return;
                ordered.push(...Array.from(group).slice(0, PER_GROUP_LIMIT));
            });
            return Array.from(new Set(ordered)).slice(0, TOTAL_LIMIT);
        };

/**
 * Identity key for a classic memory: the ids of the assistant messages it
 * covers, or the turn number when there are none.
 *
 * @param {unknown} sourceAssistantIds Used only when it is an array; falsy
 *   entries are dropped.
 * @param {number} [turn] Fallback key `turn:<n>` when no ids remain.
 * @returns {string}
 */
export const getClassicMemoryKey = (sourceAssistantIds, turn = 0) => {
            const ids = Array.isArray(sourceAssistantIds) ? sourceAssistantIds.filter(Boolean) : [];
            return ids.length > 0 ? ids.join('|') : `turn:${Number(turn) || 0}`;
        };

/**
 * Collapses runs of blank lines and trims a text to a length, marking a cut
 * with an ellipsis.
 *
 * @param {unknown} text Coerced with String(); a falsy value reads as empty.
 * @param {number} [maxLength] Upper bound; the ellipsis is appended past
 *   it when a cut is made.
 * @returns {string}
 */
export const trimMemoryText = (text, maxLength = 1800) => {
            const cleanText = String(text || '').replace(/\n{3,}/g, '\n\n').trim();
            if (cleanText.length <= maxLength) return cleanText;
            return `${cleanText.slice(0, maxLength)}...`;
        };

/**
 * Snaps a setting value onto an even number inside a range.
 *
 * @param {unknown} value Coerced with Number().
 * @param {number} min Lower bound.
 * @param {number} max Upper bound.
 * @param {number} fallback Returned when `value` is not a finite number.
 * @returns {number}
 */
export const normalizeKeepFloors = (value, min, max, fallback) => {
            const floors = Number(value);
            if (!Number.isFinite(floors)) return fallback;
            return Math.max(min, Math.min(max, Math.round(floors / 2) * 2));
        };

/**
 * A fact row as the ledger stores it. A character fact is keyed by name and
 * carries a status; a plot fact is keyed by its own text and may close.
 *
 * @typedef {Object} MemoryFact
 * @property {'character'|'plot'} factKind
 * @property {string} factKey
 * @property {string} text
 * @property {''|'open'|'closed'} status Empty for a character fact.
 * @property {string} deadline Empty unless the plot fact has one.
 */

/**
 * The payload a tool call sends for a fact, before it has been checked.
 *
 * @typedef {Object} MemoryFactPayloadInput
 * @property {unknown} [factKind]
 * @property {unknown} [factKey]
 * @property {unknown} [text]
 * @property {unknown} [status]
 * @property {unknown} [deadline]
 */

/**
 * Checks a fact payload and fills in the defaults. On success the fact itself
 * is returned; when the payload is unusable, an object holding only `error`.
 *
 * @param {MemoryFactPayloadInput} [payload]
 * @returns {MemoryFact | { error: string }}
 */
export const normalizeMemoryFactPayload = (payload = {}) => {
            const factKind = payload.factKind === FACT_KIND_PLOT ? FACT_KIND_PLOT : FACT_KIND_CHARACTER;
            const factKey = String(payload.factKey || '').trim();
            // For plots the summary *is* the row content; for characters the
            // name is the key and the text is the dynamic status.
            const text = String(factKind === FACT_KIND_PLOT ? (payload.text || factKey) : payload.text || '').trim();
            const deadline = factKind === FACT_KIND_PLOT ? String(payload.deadline || '').trim() : '';
            const status = factKind === FACT_KIND_PLOT
                ? (payload.status === 'closed' ? 'closed' : 'open')
                : '';
            if (!factKey) {
                return { error: factKind === FACT_KIND_PLOT ? '伏笔内容不能为空' : '角色名称不能为空' };
            }
            if (!text) {
                return { error: factKind === FACT_KIND_PLOT ? '伏笔内容不能为空' : '角色状态不能为空' };
            }
            return { factKind, factKey, text, status, deadline };
        };

/**
 * A closed range of turns, in ledger order.
 *
 * @typedef {Object} MemoryTurnRange
 * @property {number} fromTurn
 * @property {number} toTurn
 */

/**
 * Reads a turn range out of the free text a model writes in a memory call,
 * such as "第12–23轮", "12至23" or "第8轮". Both bounds come back positive
 * and in ascending order.
 *
 * @param {unknown} text
 * @returns {MemoryTurnRange | null} null when the text holds no range.
 */
export const parseMemoryToolTurnRange = (text) => {
            const value = String(text || '');
            const range = value.match(/第?\s*(\d+)\s*[轮]?\s*[–\-~—至到]\s*(\d+)\s*轮?/u);
            if (range) {
                const left = Number(range[1]);
                const right = Number(range[2]);
                if (left > 0 && right > 0) {
                    return { fromTurn: Math.min(left, right), toTurn: Math.max(left, right) };
                }
            }
            const single = value.match(/第\s*(\d+)\s*轮/u);
            if (single) {
                const turn = Number(single[1]);
                if (turn > 0) return { fromTurn: turn, toTurn: turn };
            }
            return null;
        };
