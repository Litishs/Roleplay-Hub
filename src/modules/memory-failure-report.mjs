// memory-failure-report — surfaces silent reconcile failures (context audit
// P0-3, 2026-12-11).
//
// The v6 reconcile chain (runRollingSummaryCheck → memory-reconcile) reports
// a failed batch digest only through console.error and a ~4s progress chip
// in the chat strip, and neither the activity journal nor the request
// diagnostics journal records the failure — a memory engine that silently
// fails every turn is indistinguishable from one that works. This module
// gives the failure a visible path: a throttled toast (10 min per session,
// reset on the next success) plus a zero-plaintext behavior event.
//
// Contract locks: tests/context-p0-contract.test.mjs.

import { RPHRequestDiagnostics } from './request-diagnostics.mjs';

const TOAST_THROTTLE_MS = 10 * 60 * 1000;
const SUMMARY_MAX_CHARS = 80;
let lastReportedAt = 0;

// Factory: the app wires showToast once; the returned reporter is called by
// useRollingSummary after EVERY reconcile (success resets the throttle,
// failure toasts + journals). Provider error text is user-facing Chinese or
// short provider messages — never prompt plaintext — so the journal summary
// carries the same truncated text the user sees.
export const createMemoryReconcileReporter = ({ showToast }) => (result) => {
    if (!result || result.reason !== 'failed') {
        lastReportedAt = 0;
        return;
    }
    const message = String(result.error || '').trim();
    RPHRequestDiagnostics?.behavior?.({
        name: 'memory_reconcile',
        result: 'failed',
        summary: message.slice(0, SUMMARY_MAX_CHARS)
    });
    const now = Date.now();
    if (now - lastReportedAt < TOAST_THROTTLE_MS) return;
    lastReportedAt = now;
    const detail = message ? `：${message}` : '';
    if (typeof showToast === 'function') {
        showToast(`记忆总结失败${detail}，可在记忆面板点击「立即总结」重试`, 'error', 5000);
    }
};
