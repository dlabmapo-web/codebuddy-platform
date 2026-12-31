import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { classroomCorpus } from './corpus.mjs';
import { compareCohort } from './application-parity.mjs';

function report(sessions, cases = 5) {
    const rows = classroomCorpus.slice(0, 2).map(({ code, kind, status, score, caseOutcome }) => ({
        submissionId: kind + sessions, correct: true, commitVerified: true, workload: kind, status, score,
        sourceDigest: 'sha256:' + createHash('sha256').update(code).digest('hex'), caseOutcomes: Array(cases).fill(caseOutcome),
    }));
    const lastReadiness = { ready: true, sessions, sessionTests: 10 };
    const postCohortReadiness = { ...lastReadiness, sessionTests: 10 + (sessions && cases > 1 ? 2 * cases : 0) };
    return { status: 'PASS', lastReadiness, bursts: [{ runtimeFingerprint: 'python', postCohortReadiness, rows }] };
}

test('match saved grades regardless of arrival order and count single-test fallbacks', () => {
    const on = report(true);
    on.bursts[0].rows.reverse();
    assert.equal(compareCohort(report(false), on, 2, 5).sessionTests, 10);
    assert.equal(compareCohort(report(false, 1), report(true, 1), 2, 1).sessionTests, 0);
});

test('a flag, a correct total or a successful benchmark alone cannot pass the comparison', () => {
    for (const change of [
        b => b.postCohortReadiness.sessionTests--, b => b.rows[0].score--, b => b.rows[0].caseOutcomes.pop(),
        b => b.rows[0].caseOutcomes[0] = 'SKIPPED', b => b.rows[0].sourceDigest = 'other',
        b => b.rows[0].commitVerified = false, b => b.rows.pop(), b => b.runtimeFingerprint = 'other',
    ]) {
        const on = report(true);
        change(on.bursts[0]);
        assert.throws(() => compareCohort(report(false), on, 2, 5));
    }
});
