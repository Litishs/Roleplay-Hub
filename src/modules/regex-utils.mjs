// regex-utils — small shared helpers for regex script processing.

// The implementation lives in card-utils.mjs (which must stay import-free for
// the UMD shim used by character/index.html); this module re-exports it so the
// main app keeps its historical import path. The workshop page calls the same
// helper through the UMD global, keeping one source of truth on both sides.
import { RPHubCardUtils } from './card-utils.mjs';

export const replaceMatched = RPHubCardUtils.replaceMatched;
