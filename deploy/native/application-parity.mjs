import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { classroomCorpus } from './corpus.mjs';

export function compareCohort(off, on, clients, cases) {
    const project = (report, sessions) => {
        assert.equal(report.status, 'PASS');
        assert.equal(report.bursts.length, 1);
        const [{ runtimeFingerprint, rows, postCohortReadiness: after }] = report.bursts;
        const before = report.lastReadiness;
        assert.ok(runtimeFingerprint && before.ready && after.ready);
        assert.equal(before.sessions, sessions);
        assert.equal(after.sessions, sessions);
        assert.equal(after.sessionTests - before.sessionTests, sessions && cases > 1 ? clients * cases : 0,
            'wrong number of test results from the session protocol');
        assert.equal(rows.length, clients);
        assert.equal(new Set(rows.map(r => r.submissionId)).size, clients);
        // Completion order and synthetic IDs differ. Preserve multiplicity,
        // the digest of the submitted program and the order of its test results.
        const grades = rows.map(({ correct, commitVerified, workload, sourceDigest, status, score, caseOutcomes }) => {
            assert.ok(correct && commitVerified);
            return { workload, sourceDigest, status, score, caseOutcomes };
        }).sort((a, b) => a.sourceDigest.localeCompare(b.sourceDigest));
        return { runtimeFingerprint, grades };
    };
    const reference = project(off, false);
    const candidate = project(on, true);
    assert.deepEqual(candidate, reference, `${clients} clients, ${cases} tests: saved grades differ`);
    const expected = Array.from({ length: clients }, (_, i) => {
        const { kind: workload, code, status, score, caseOutcome } = classroomCorpus[i % classroomCorpus.length];
        const sourceDigest = 'sha256:' + createHash('sha256').update(code).digest('hex');
        return { workload, sourceDigest, status, score, caseOutcomes: Array(cases).fill(caseOutcome) };
    }).sort((a, b) => a.sourceDigest.localeCompare(b.sourceDigest));
    assert.deepEqual(candidate.grades, expected, 'unexpected application corpus');
    return { clients, cases, matched: clients, sessionTests: cases > 1 ? clients * cases : 0 };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    const cohorts = [];
    for (const clients of [1, 2, 4, 10, 20]) {
        for (const cases of [1, 5, 10]) {
            const load = async suffix => JSON.parse(await readFile(join(process.argv[2], `application${suffix}-${clients}-${cases}.json`), 'utf8'));
            const [off, on] = await Promise.all([load('-off'), load('')]);
            cohorts.push(compareCohort(off, on, clients, cases));
        }
    }
    const pairs = cohorts.reduce((n, c) => n + c.matched, 0);
    console.log(JSON.stringify({ gate: 'application-parity', status: 'PASS', pairs, cohorts }));
}
