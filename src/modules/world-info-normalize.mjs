// world-info-normalize — the shape of a world-info entry, and the two
// functions that produce it. normalizeWorldInfoEntry turns an entry as stored
// or as exported by SillyTavern into that shape; parseWorldInfoKeysText
// splits the comma-separated key line of the editor. Moved out of app.mjs
// setup() (architecture slimming B2, 2026-12-20); pure over its inputs. The
// list of system-owned entry names is a parameter, because it is state that
// app.mjs owns. Locks: tests/world-info-normalize.test.mjs and
// tests/module-free-variables.test.mjs.

/**
 * Where in the prompt an entry is inserted.
 *
 * @typedef {'system_top'|'global_note'|'before_char'|'after_char'|'at_depth'|'user_top'|'assistant_top'} WorldInfoPosition
 */

/**
 * A world-info entry in the shape the app stores and matches against.
 *
 * @typedef {Object} WorldInfoEntry
 * @property {string} comment
 * @property {string} content
 * @property {boolean} enabled
 * @property {'character'|'global'} scope
 * @property {string[]} keys OR triggers; a nested group is flattened.
 * @property {boolean} useRegex
 * @property {boolean} constant
 * @property {WorldInfoPosition} position
 * @property {number} order
 * @property {number} depth
 * @property {number | null} scanDepth null = follow the global setting.
 * @property {number | null} stickyTurns null = follow the global setting.
 * @property {number} probability
 * @property {boolean} useProbability
 */

/**
 * An entry as stored, or as a card export gives it. Field names vary
 * (ST uses snake_case, older builds used other aliases), so every field is
 * optional here.
 *
 * @typedef {Record<string, any>} WorldInfoEntryInput
 */

/**
 * Normalizes one entry: ST position names and numbers are mapped, boolean and
 * number fields are coerced, aliases are read, and the `extensions` object is
 * merged over the root.
 *
 * @param {WorldInfoEntryInput} entry
 * @param {string[]} systemWorldInfoNames Entries owned by the system; an entry
 *   whose comment is on this list is always global.
 * @returns {WorldInfoEntry}
 */
export const normalizeWorldInfoEntry = (entry, systemWorldInfoNames) => {
            // Create a merged object from root and extensions for robust parsing
            // FIX: Extensions should override root properties as they usually contain more specific/updated settings
            const mergedEntry = { ...entry };
            const ext = entry.extensions || {};
            Object.keys(ext).forEach(key => {
                if (ext[key] !== undefined && ext[key] !== null) {
                    mergedEntry[key] = ext[key];
                }
            });
            delete mergedEntry.extensions; // Clean up

            // Helper to safely convert values to boolean
            /**
             * The strings 'true' and 'false' are read as booleans (in any
             * letter case); a missing value gives the default; anything else
             * goes by its truthiness.
             *
             * @param {unknown} value
             * @param {boolean} defaultValue
             * @returns {boolean}
             */
            const toBoolean = (value, defaultValue) => {
                if (value === undefined || value === null) return defaultValue;
                if (typeof value === 'string') {
                    if (value.toLowerCase() === 'false') return false;
                    if (value.toLowerCase() === 'true') return true;
                }
                return !!value;
            };

            // Helper to safely convert values to number
            /**
             * A missing value, an empty string or one that is not a number
             * gives the default.
             *
             * @param {unknown} value
             * @param {number | null} defaultValue null means "not set".
             * @returns {number | null}
             */
            const toNumber = (value, defaultValue) => {
                if (value === undefined || value === null || value === '') return defaultValue;
                const num = Number(value);
                return isNaN(num) ? defaultValue : num;
            };

            // Normalize keys (ST uses 'keys' array, but some exports might be comma string)
            // Also handle 'key' (singular) which appears in some exports like the example json
            let keys = mergedEntry.keys || mergedEntry.key || [];
            if (typeof keys === 'string') {
                keys = keys.split(/[,，]/).map(k => k.trim()).filter(Boolean);
            } else if (Array.isArray(keys)) {
                // Context audit P0-4 (2026-12-11): ST "selective" exports carry
                // key groups as arrays of arrays. We have no AND semantics, so
                // flatten one level into OR triggers — the previous behavior
                // kept the nested array, String(['a','b']) became "a,b" and
                // the entry could never match anything.
                keys = keys
                    .flatMap(k => (Array.isArray(k) ? k : [k]))
                    .map(k => String(k || '').trim())
                    .filter(Boolean);
            } else {
                keys = [];
            }

            // Map ST position to our internal values with improved logic
            /** @type {WorldInfoPosition} */
            let position = 'at_depth'; // Default
            const stPos = mergedEntry.position;
            const validPositions = ['system_top', 'global_note', 'before_char', 'after_char', 'at_depth', 'user_top', 'assistant_top'];

            /** @type {Record<string, WorldInfoPosition>} */
            const posNameMap = {
                'before_character': 'before_char',
                'after_character': 'after_char',
                'character_top': 'before_char',
                'character_bottom': 'after_char',
                'before_examples': 'before_char',
                'after_examples': 'after_char',
                'example_top': 'before_char',
                'example_bottom': 'after_char',
                'an_top': 'global_note',
                'author_note': 'global_note',
                'an_bottom': 'global_note'
            };

            if (typeof stPos === 'string') {
                let lowerPos = stPos.toLowerCase().replace(/ /g, '_');
                // Handle standard mappings
                if (posNameMap[lowerPos]) {
                    lowerPos = posNameMap[lowerPos];
                }

                // Every element of validPositions is a position name, so a
                // match is one too.
                const foundPos = /** @type {WorldInfoPosition | undefined} */ (validPositions.find(p => p === lowerPos));
                if (foundPos) {
                    position = foundPos;
                }
            } else if (typeof stPos === 'number' || (typeof stPos === 'string' && !isNaN(Number(stPos)) && validPositions.indexOf(stPos) === -1)) {
                const numPos = Number(stPos);
                // External card standard position mapping
                // 0: Before Char
                // 1: After Char
                // 2: AN Top
                // 3: AN Bottom
                // 4: At Depth
                /** @type {Record<number, WorldInfoPosition>} */
                const posMap = {
                    0: 'before_char',
                    1: 'after_char',
                    2: 'global_note',
                    3: 'global_note',
                    4: 'at_depth',
                };
                position = posMap[numPos] !== undefined ? posMap[numPos] : 'at_depth';
            }

            // Explicitly handle mapped fields to ensure extensions override correctly
            // Extensions often use snake_case while we prefer camelCase or vice versa in some legacy
            /**
             * The first of the field names that is set on the entry, or the
             * default when none of them is.
             *
             * @param {string[]} keys Field names to try, in order.
             * @param {unknown} defaultValue
             * @returns {any}
             */
            const getValue = (keys, defaultValue) => {
                for (const key of keys) {
                    if (mergedEntry[key] !== undefined && mergedEntry[key] !== null) {
                        return mergedEntry[key];
                    }
                }
                return defaultValue;
            };
            return {
                // --- Basic Info ---
                comment: getValue(['comment'], ''),
                content: getValue(['content'], ''),
                enabled: toBoolean(getValue(['enabled'], true), true) && !toBoolean(getValue(['disable', 'disabled'], false), false),
                scope: systemWorldInfoNames.includes(getValue(['comment'], '')) || getValue(['scope'], 'character') === 'global' ? 'global' : 'character',

                // --- Keys & Matching ---
                keys: keys,
                useRegex: toBoolean(getValue(['use_regex', 'useRegex'], false), false),
                constant: toBoolean(getValue(['constant'], false), false),

                // --- Position & Order ---
                position: position,
                order: toNumber(getValue(['insertion_order', 'order'], 0), 0),
                depth: toNumber(getValue(['depth'], 4), 4),
                scanDepth: toNumber(getValue(['scan_depth', 'scanDepth'], null), null),
                // Steward M3: null = follow the global stickyTurns setting.
                stickyTurns: toNumber(getValue(['sticky_turns', 'stickyTurns'], null), null),
                probability: toNumber(getValue(['probability'], 100), 100),
                useProbability: toBoolean(getValue(['useProbability', 'use_probability'], true), true),
            };
        };

/**
 * Splits the key line of the world-info editor into keys. Keys are separated
 * by an ASCII or a full-width comma.
 *
 * With `preserveRegex` off, a `/regex/` key is split like any other text.
 * With it on, a comma inside `/.../` (and inside a character class `[...]`
 * there) does not split, so a regex key survives intact.
 *
 * @param {unknown} text
 * @param {boolean} [preserveRegex]
 * @returns {string[]}
 */
export const parseWorldInfoKeysText = (text, preserveRegex = false) => {
            const rawText = String(text || '');
            if (!preserveRegex) {
                return rawText.split(/[,，]/)
                    .map(key => key.trim())
                    .filter(Boolean);
            }

            const parts = [];
            let current = '';
            let inRegex = false;
            let inClass = false;
            let escaped = false;

            for (const char of rawText) {
                if (escaped) {
                    current += char;
                    escaped = false;
                    continue;
                }
                if (inRegex) {
                    current += char;
                    if (char === '\\') {
                        escaped = true;
                    } else if (char === '[') {
                        inClass = true;
                    } else if (char === ']') {
                        inClass = false;
                    } else if (char === '/' && !inClass) {
                        inRegex = false;
                    }
                    continue;
                }
                if (char === ',' || char === '，') {
                    parts.push(current);
                    current = '';
                    continue;
                }
                if (char === '/' && !current.trim()) {
                    inRegex = true;
                }
                current += char;
            }
            parts.push(current);

            return parts
                .map(key => key.trim())
                .filter(Boolean);
        };
