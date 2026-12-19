// regex-normalize — the shape of a regex script, and the function that
// produces it. normalizeRegexScript turns a script as stored or as exported by
// SillyTavern into that shape. Moved out of app.mjs setup() (architecture
// slimming B2, 2026-12-20); pure over its inputs. The list of system-owned
// script names came along, because it is a constant rather than state. Locks:
// tests/regex-normalize.test.mjs and tests/module-free-variables.test.mjs.

/**
 * Names of the regex scripts the app itself owns. They are always global,
 * whatever scope the card or the fallback says.
 *
 * @type {string[]}
 */
export const systemRegexNames = ['Auto Replace {{user}}', 'NAI画图正则'];

/**
 * A regex script in the shape the app stores and runs. A script either
 * rewrites what the user sends (markdownOnly) or what the model sees
 * (promptOnly); when both are set, promptOnly wins.
 *
 * `name`, `regex` and `replacement` are only carried over from the input: a
 * script that arrives without them stays without them. Every other field is
 * filled in by normalizeRegexScript.
 *
 * @typedef {Object} RegexScript
 * @property {boolean} enabled
 * @property {string} [name]
 * @property {string} [regex] The pattern.
 * @property {string} [replacement]
 * @property {string} flags
 * @property {number[]} placement Which message roles the script runs on.
 * @property {boolean} markdownOnly
 * @property {boolean} promptOnly
 * @property {boolean} runOnEdit
 * @property {number | null} minDepth null = no lower bound.
 * @property {number | null} maxDepth null = no upper bound.
 * @property {'character'|'global'} scope
 */

/**
 * A script as stored, or as a card export gives it. Older builds and ST
 * exports use other field names (scriptName, findRegex, replaceString,
 * regexFlags, disabled), which are all read.
 *
 * @typedef {Record<string, any>} RegexScriptInput
 */

/**
 * Normalizes one script: legacy field names are mapped, defaults are filled
 * in and `disabled` is turned into `enabled`.
 *
 * @param {RegexScriptInput} [script]
 * @param {'character'|'global'} [fallbackScope] Used when the script names no scope.
 * @returns {RegexScript}
 */
export const normalizeRegexScript = (script = {}, fallbackScope = 'character') => {
            // Every field RegexScript requires is filled in below; the spread
            // alone does not carry them.
            const normalized = /** @type {RegexScript & Record<string, any>} */ ({ ...script });
            if (normalized.disabled !== undefined) {
                normalized.enabled = !normalized.disabled;
            } else if (normalized.enabled === undefined) {
                normalized.enabled = true;
            }
            if (!normalized.name && normalized.scriptName) normalized.name = normalized.scriptName;
            if (!normalized.regex && normalized.findRegex) normalized.regex = normalized.findRegex;
            if (!normalized.replacement && normalized.replaceString) normalized.replacement = normalized.replaceString;
            if (!normalized.flags && normalized.regexFlags) normalized.flags = normalized.regexFlags;
            if (!normalized.flags) normalized.flags = 'g';
            if (!Array.isArray(normalized.placement)) normalized.placement = [1, 2];
            if (normalized.markdownOnly === undefined) normalized.markdownOnly = false;
            if (normalized.promptOnly === undefined) normalized.promptOnly = false;
            if (normalized.markdownOnly && normalized.promptOnly) normalized.promptOnly = false;
            if (normalized.runOnEdit === undefined) normalized.runOnEdit = false;
            if (normalized.minDepth === undefined) normalized.minDepth = null;
            if (normalized.maxDepth === undefined) normalized.maxDepth = null;
            normalized.scope = normalized.scope === 'global' || fallbackScope === 'global' || systemRegexNames.includes(normalized.name || normalized.scriptName)
                ? 'global'
                : 'character';
            delete normalized.disabled;
            return normalized;
        };
