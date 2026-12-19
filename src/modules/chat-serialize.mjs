// chat-serialize — the shape of a stored chat message. A message in memory
// carries runtime state (reveal animation flags, open/closed UI state, fields
// prefixed with an underscore); serializeChatMessage strips all of it and
// turns reactive proxies into plain data before a message reaches storage.
// Moved out of app.mjs setup() (architecture slimming B2, 2026-12-20). The
// unwrap function is a parameter: the app's one reads Vue.toRaw, and a module
// under src/modules does not import Vue. Locks:
// tests/chat-serialize.test.mjs and tests/module-free-variables.test.mjs.

import { generateUUID } from './utils.mjs';

/**
 * Message fields that only make sense while the app is running. They are
 * never written to storage.
 *
 * @type {ReadonlySet<string>}
 */
export const CHAT_RUNTIME_ONLY_FIELDS = new Set([
    'shouldAnimate', 'skipReveal', 'isEditing_Message', 'editContent',
    'isCotOpen', 'isReasoningOpen', 'isReasoningUserToggled', 'isReasoningAutoCollapsed',
    'styleFilterHits'
]);

/**
 * How far a stored message had got when it was saved.
 *
 * @typedef {'draft'|'final'} ChatStorageStatus
 */

/**
 * A chat message as it is stored: plain data, no runtime-only fields, no
 * field prefixed with an underscore.
 *
 * @typedef {Object} StoredChatMessage
 * @property {string} id Assigned here when the message has none.
 * @property {ChatStorageStatus} storageStatus
 */

/**
 * Fields on a message in memory that are for the running app only. Anything
 * not listed here is kept as it is.
 *
 * @typedef {Record<string, any>} LiveChatMessage
 */

/**
 * Turns a message into plain data for storage. The runtime-only fields and
 * every underscore-prefixed field are removed, a missing id is generated (and
 * written back onto the live message), and the storage status is set.
 *
 * @param {LiveChatMessage | null | undefined} message
 * @param {(value: any) => any} unwrap Turns a reactive proxy into plain data.
 * @param {ChatStorageStatus | null} [statusOverride] Falls back to the
 *   message's own status, then to 'final'.
 * @returns {StoredChatMessage}
 */
export const serializeChatMessage = (message, unwrap, statusOverride = null) => {
            const plain = unwrap(message || {});
            if (!plain.id) {
                plain.id = generateUUID();
                if (message && typeof message === 'object') message.id = plain.id;
            }
            CHAT_RUNTIME_ONLY_FIELDS.forEach(field => delete plain[field]);
            Object.keys(plain).filter(key => key.startsWith('_')).forEach(key => delete plain[key]);
            plain.storageStatus = statusOverride || plain.storageStatus || 'final';
            return plain;
        };
