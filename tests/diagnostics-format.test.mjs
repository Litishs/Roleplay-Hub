// Runtime (ESM import) tests for src/modules/diagnostics-format.mjs.
// The module moved out of app.mjs in architecture slimming C1 (step 2).
// Timestamp tiers use now-relative stamps for the short tiers (they can only
// be expressed against the current clock) and fixed dates for the day tiers,
// so no assertion depends on the moment the suite happens to run.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
    DIAGNOSTICS_SEVERITY_RANK,
    DIAGNOSTICS_SEVERITY_DOT_CLASS,
    DIAGNOSTICS_RESULT_LABELS,
    diagnosticsSeverityDotClass,
    diagnosticsResultLabel,
    formatDiagnosticsTime
} from '../src/modules/diagnostics-format.mjs';

const stampOf = (date) => {
    const pad = (n) => String(n).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
};

// --- severity ranks and dot classes ---

test('severity rank orders fatal worst and unknown severities last', () => {
    assert.deepEqual(DIAGNOSTICS_SEVERITY_RANK, { fatal: 0, error: 1, warn: 2, info: 3 });
});

test('severity dot classes map the four known severities', () => {
    assert.equal(diagnosticsSeverityDotClass('fatal'), 'bg-red-500');
    assert.equal(diagnosticsSeverityDotClass('error'), 'bg-red-500');
    assert.equal(diagnosticsSeverityDotClass('warn'), 'bg-amber-500');
    assert.equal(diagnosticsSeverityDotClass('info'), 'bg-gray-400');
    assert.deepEqual(DIAGNOSTICS_SEVERITY_DOT_CLASS, {
        fatal: 'bg-red-500', error: 'bg-red-500', warn: 'bg-amber-500', info: 'bg-gray-400'
    });
});

test('an unknown severity falls back to the neutral dot class', () => {
    assert.equal(diagnosticsSeverityDotClass('critical'), 'bg-gray-400');
    assert.equal(diagnosticsSeverityDotClass(undefined), 'bg-gray-400');
    assert.equal(diagnosticsSeverityDotClass(''), 'bg-gray-400');
});

// --- result labels ---

test('result labels map the five known results', () => {
    assert.deepEqual(DIAGNOSTICS_RESULT_LABELS, {
        failed: '失败', timed_out: '超时', cancelled: '已取消', interrupted: '中断', skipped: '跳过'
    });
});

test('the result label prefers the error message over the mapped label', () => {
    assert.equal(
        diagnosticsResultLabel({ error: { message: 'boom' }, result: 'failed' }),
        'boom'
    );
});

test('the result label falls back through the label, the raw result, then empty', () => {
    assert.equal(diagnosticsResultLabel({ result: 'timed_out' }), '超时');
    assert.equal(diagnosticsResultLabel({ result: 'weird_state' }), 'weird_state');
    assert.equal(diagnosticsResultLabel({}), '');
    assert.equal(diagnosticsResultLabel(null), '');
    assert.equal(diagnosticsResultLabel(undefined), '');
});

// --- formatDiagnosticsTime ---

test('an unparseable stamp is returned as-is', () => {
    assert.equal(formatDiagnosticsTime('garbage'), 'garbage');
    assert.equal(formatDiagnosticsTime(''), '');
    assert.equal(formatDiagnosticsTime(null), '');
    assert.equal(formatDiagnosticsTime(undefined), '');
});

test('a stamp within the last minute reads 刚刚', () => {
    assert.equal(formatDiagnosticsTime(stampOf(new Date(Date.now() - 10 * 1000))), '刚刚');
});

test('a stamp within the last hour reads N 分钟前', () => {
    assert.equal(formatDiagnosticsTime(stampOf(new Date(Date.now() - 5 * 60 * 1000))), '5 分钟前');
});

test('a stamp just past the minute boundary leaves the 刚刚 tier', () => {
    // 60.5s sits strictly inside the discriminating window [60s, 61s), so
    // both branches of the boundary are pinned without racing the clock.
    assert.equal(formatDiagnosticsTime(stampOf(new Date(Date.now() - 60.5 * 1000))), '1 分钟前');
});

test('a stamp earlier today reads 今天 HH:mm', () => {
    // Only meaningful when the day is more than an hour old; the first hour
    // after midnight would classify the midnight stamp as 刚刚/分钟前 instead.
    const now = new Date();
    if (now.getHours() < 2) return; // skip near-midnight runs
    const morning = new Date(now);
    morning.setHours(0, 1, 0, 0);
    assert.equal(formatDiagnosticsTime(stampOf(morning)), '今天 00:01');
});

test('an older stamp reads M-D HH:mm with a fixed date', () => {
    assert.equal(formatDiagnosticsTime('2024-01-05 08:30:00'), '1-5 08:30');
    assert.equal(formatDiagnosticsTime('2024-12-30 23:05:00'), '12-30 23:05');
});

test('sameDay requires the year to match, not just the day-of-month', () => {
    const now = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    const stampFor = (year, month, day, clock) => `${year}-${pad(month)}-${pad(day)} ${clock}`;
    const todayDay = now.getDate();
    const otherMonth = now.getMonth() + 1 === 12 ? 11 : now.getMonth() + 2;
    // Same day-of-month (clamped to 28), different year: not "today".
    const day = Math.min(todayDay, 28);
    const oldDate = new Date(now.getFullYear() - 2, otherMonth - 1, day, 8, 30);
    assert.equal(
        formatDiagnosticsTime(stampFor(now.getFullYear() - 2, otherMonth, day, '08:30:00')),
        `${oldDate.getMonth() + 1}-${oldDate.getDate()} 08:30`
    );
});

test('sameDay requires the date to match, not just year and month', () => {
    const now = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    // Same year and month, a day-of-month that differs from today's. Use the
    // day before when one exists in this month: on the 1st every other day
    // is in the future and the relative branch reads 刚刚, so only the
    // sameDay exclusion is observable there.
    const today = now.getDate();
    const otherDay = today === 1 ? 2 : today - 1;
    const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(otherDay)} 08:30:00`;
    const result = formatDiagnosticsTime(stamp);
    if (today === 1) {
        assert.notEqual(result, '今天 08:30', 'a same-month future day must not read as 今天');
    } else {
        assert.equal(result, `${now.getMonth() + 1}-${otherDay} 08:30`);
    }
});
