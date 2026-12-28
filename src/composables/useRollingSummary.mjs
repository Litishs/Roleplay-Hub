// useRollingSummary — rolling memory trigger adapter (v6 L1)
//
// The chain logic moved to src/modules/memory-reconcile.mjs, the single
// writer of the memory ledger. This composable keeps the historical entry
// point that the panel, the patrol scheduler and the retry path call, and
// owns the only UI-facing concerns left: the disabled-memory guard, the
// "nothing to summarize" toast on a forced run, and the reconcile failure
// reporter (context audit P0-3, 2026-12-11) — every silent per-turn failure
// now toasts once (throttled) and lands in the activity journal.
//
// Capacity era (plan 上下文容量与软阈值方案 v2 §4.4): this adapter also owns
// the pressure-compaction triggers. `pressure` — the capacity gate needs
// held floors covered before it may release them; we squeeze the retention
// window down to the live floor so those turns become pending batches and
// run the NORMAL reconcile pipeline (same batches, same invariants — only
// the selection window moves, never below the assembler's live floor).
// `idle` — after a completed reply the projected next-round usage above the
// soft line starts a background squeeze so the next send doesn't stall.
// `model-switch` — wiring in app.mjs calls the same runner after the chat
// model (and its capacity) shrinks under the live history.
//
// Contract locks: tests/composables-contract.test.mjs,
// tests/memory-summary-contract.test.mjs.

import { CONTEXT_SOFT_TRIGGER_RATIO } from '../modules/context-capacity.mjs';

export function useRollingSummary(deps) {
    const {
        currentCharacter,
        chatHistory,
        memorySettings,
        showToast,
        buildConversationTurnSnapshot,
        reconcileMemory,
        reportReconcileResult,
        // Pressure squeeze floor: the retention window never squeezes below
        // the assembler's live floor (plan v2: MIN_CONTEXT_FLOORS = 6).
        pressureKeepFloors = 6,
        getContextCapacity = null,
        getMaxOutputTokens = null
    } = deps;
    const runRollingSummaryCheck = async (options = {}) => {
        if (!memorySettings.enabled || !currentCharacter.value?.uuid) return false;
        const result = await reconcileMemory({ force: options.force === true });
        if (typeof reportReconcileResult === 'function') reportReconcileResult(result);
        if (options.force === true && result?.reason === 'no-pending' && Number(result?.processed) === 0) {
            const turnCount = buildConversationTurnSnapshot(chatHistory.value, { includeSystem: false }).turns.length;
            // Steward A1: keepFloors is a floor count, not a turn count — say
            // 楼 and keep the turn count separate so the two units never blur.
            showToast(`当前对话 ${turnCount} 轮还没有轮次完全滑出保留窗口（${memorySettings.keepFloors} 楼），暂无需要总结的内容，继续聊天后会自动总结`, 'info');
        }
        return Number(result?.processed) > 0;
    };

    // One squeeze at a time; a second trigger (or the patrol) reconciles
    // against the 'busy' guard inside the reconciler instead of racing the
    // window restore below.
    let squeezeInFlight = false;
    const requestPressureCompaction = async (_options = {}) => {
        if (!memorySettings.enabled || !currentCharacter.value?.uuid) {
            return { processed: 0, folded: 0, reason: 'disabled' };
        }
        if (squeezeInFlight) return { processed: 0, folded: 0, reason: 'busy' };
        squeezeInFlight = true;
        const originalKeepFloors = memorySettings.keepFloors;
        try {
            memorySettings.keepFloors = Math.max(
                1,
                Math.min(Number(originalKeepFloors) || pressureKeepFloors, pressureKeepFloors)
            );
            const result = await reconcileMemory({ force: true });
            if (typeof reportReconcileResult === 'function') reportReconcileResult(result);
            return result;
        } finally {
            memorySettings.keepFloors = originalKeepFloors;
            squeezeInFlight = false;
        }
    };

    // Idle prediction (plan v2 §4.4): last input + fresh output + the output
    // reservation above the soft line → background squeeze now, so the next
    // send's pre-send wait stays the fallback, not the norm.
    const maybeIdlePressureCompaction = ({ inputTokens = 0, outputTokens = 0 } = {}) => {
        if (!memorySettings.enabled || typeof getContextCapacity !== 'function') return false;
        const capacity = getContextCapacity();
        const reserved = typeof getMaxOutputTokens === 'function' ? Number(getMaxOutputTokens()) || 0 : 0;
        const projected = Number(inputTokens) + Number(outputTokens) + reserved;
        if (!(projected > capacity.tokens * CONTEXT_SOFT_TRIGGER_RATIO)) return false;
        requestPressureCompaction({ reason: 'idle' }).catch(() => {});
        return true;
    };

    return { runRollingSummaryCheck, requestPressureCompaction, maybeIdlePressureCompaction };
}
