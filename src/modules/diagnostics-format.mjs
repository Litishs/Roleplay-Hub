// Formatting helpers for the diagnostics failure list: severity ranks, dot classes, result labels and relative timestamps.

/**
 * Sort rank per severity for the settings-page failure list (lower sorts
 * first); the reader falls back to 9 for unknown severities.
 *
 * @type {Record<string, number>}
 */
export const DIAGNOSTICS_SEVERITY_RANK = { fatal: 0, error: 1, warn: 2, info: 3 };

/**
 * Tail-dot background class per severity in the failure list.
 *
 * @type {Record<string, string>}
 */
export const DIAGNOSTICS_SEVERITY_DOT_CLASS = {
    fatal: 'bg-red-500',
    error: 'bg-red-500',
    warn: 'bg-amber-500',
    info: 'bg-gray-400'
};

/**
 * Chinese label per known journal result.
 *
 * @type {Record<string, string>}
 */
export const DIAGNOSTICS_RESULT_LABELS = {
    failed: '失败', timed_out: '超时', cancelled: '已取消',
    interrupted: '中断', skipped: '跳过'
};

/**
 * Dot class for a severity, falling back to the neutral gray dot.
 *
 * @param {string | undefined} severity
 * @returns {string}
 */
export const diagnosticsSeverityDotClass = (severity) => DIAGNOSTICS_SEVERITY_DOT_CLASS[severity] || 'bg-gray-400';

/**
 * Label for a journal record: the error message wins over the mapped result
 * label, which wins over the raw result string; empty when none apply.
 *
 * @param {{ error?: { message?: string }, result?: string } | null | undefined} record
 * @returns {string}
 */
export const diagnosticsResultLabel = (record) => record?.error?.message
    || DIAGNOSTICS_RESULT_LABELS[record?.result]
    || record?.result
    || '';

// "刚刚 / N 分钟前 / 今天 HH:mm / M-D HH:mm" — startedAt is the local
// "YYYY-MM-DD HH:mm:ss" stamp the journal writes on creation.
/**
 * Relative timestamp for a journal record's startedAt stamp; unparseable
 * input is returned as-is.
 *
 * @param {unknown} startedAt Coerced with String().
 * @returns {string}
 */
export const formatDiagnosticsTime = (startedAt) => {
    const parsed = new Date(String(startedAt || '').replace(' ', 'T'));
    if (Number.isNaN(parsed.getTime())) return String(startedAt || '');
    const diffMs = Date.now() - parsed.getTime();
    /** @param {number} n */
    const pad = (n) => String(n).padStart(2, '0');
    const clock = `${pad(parsed.getHours())}:${pad(parsed.getMinutes())}`;
    if (diffMs < 60 * 1000) return '刚刚';
    if (diffMs < 60 * 60 * 1000) return `${Math.floor(diffMs / (60 * 1000))} 分钟前`;
    const now = new Date();
    const sameDay = parsed.getFullYear() === now.getFullYear()
        && parsed.getMonth() === now.getMonth()
        && parsed.getDate() === now.getDate();
    if (sameDay) return `今天 ${clock}`;
    return `${parsed.getMonth() + 1}-${parsed.getDate()} ${clock}`;
};
