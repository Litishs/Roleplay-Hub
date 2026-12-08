'use strict';

// chat-integrity — pure aggregation for the diagnostics chatIntegrity section
// (data-safety P1, plan §5.4).
//
// The native chatAudit() bridge returns one row per chat scope:
//   { characterId, messages, positions, latestSaved }
// where characterId is the STORAGE scope id (the character uuid for main, or
// "<uuid>__branch__<branchId>" for branches). This module classifies rows:
//   healthy   — messages === positions
//   collapsed — messages > positions (the 10-19 shape: legacy rows squeezed
//               into fewer positions; reported per D2, never auto-repaired)
//   orphan    — the owning character no longer exists, or the owning branch
//               is gone from its character's branch list (the leftover scopes
//               of the 10-19 wipe live here)
// Pure data in, pure report out: no storage access, no toasts, no repair.

import { SCOPE_SEPARATOR, getOwnerId, isBranchScopeId } from './story-branch.mjs';

const asCount = (value) => {
    const n = Number(value);
    return Number.isFinite(n) && n >= 0 ? Math.floor(n) : 0;
};

const buildChatIntegrityReport = (auditRows, characters, branchesByCharacterId = {}) => {
    const knownUuids = new Set((characters || [])
        .map(character => String(character?.uuid || ''))
        .filter(Boolean));
    const healthy = [];
    const collapsed = [];
    const orphan = [];
    (auditRows || []).forEach(row => {
        const scopeId = String(row?.characterId ?? '');
        if (!scopeId) return;
        const isBranch = isBranchScopeId(scopeId);
        const owner = String(getOwnerId(scopeId) || '');
        const entry = {
            scopeId,
            characterId: owner,
            branchId: isBranch ? scopeId.slice(scopeId.indexOf(SCOPE_SEPARATOR) + SCOPE_SEPARATOR.length) : null,
            messages: asCount(row?.messages),
            positions: asCount(row?.positions),
            latestSaved: asCount(row?.latestSaved)
        };
        let reason = null;
        if (!owner || !knownUuids.has(owner)) {
            // Numeric owner ids are the pre-uuid chat rows that 3ff22ad keeps
            // alive as the permanent backup layer (the migration-on-read
            // copies them into uuid scopes and leaves them in place) — they
            // would otherwise report character_missing forever. Classify them
            // separately (plan §5.6) so the orphan list stays a clean
            // signal for real wipe residue (D2's manual cleanup list).
            reason = /^\d+$/.test(owner) ? 'legacy_numeric' : 'character_missing';
        } else if (isBranch) {
            const branchIds = (branchesByCharacterId?.[owner] || [])
                .map(branch => String(branch?.id || ''));
            if (!branchIds.includes(entry.branchId)) reason = 'branch_missing';
        }
        if (reason) {
            entry.reason = reason;
            orphan.push(entry);
            return;
        }
        if (entry.messages > entry.positions) {
            entry.overflow = entry.messages - entry.positions;
            collapsed.push(entry);
            return;
        }
        healthy.push({
            scopeId: entry.scopeId,
            messages: entry.messages,
            positions: entry.positions,
            latestSaved: entry.latestSaved
        });
    });
    return { healthy, collapsed, orphan };
};

const RPHChatIntegrity = { buildChatIntegrityReport };

export { RPHChatIntegrity, buildChatIntegrityReport };
