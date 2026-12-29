import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, chmod, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHmac } from 'node:crypto';
import { createServer } from 'node:http';
import { parseArgs, loadAuthority, loopback, summarize, assertSloEvidence, matchesExpectedGrade, awaitNativeReadiness, verifyFixture, submissionStages, summarizeStages, assertClassEvidence } from './benchmark-native-classroom.mjs';
const args = ['--fixture', '/fixture', '--output', '/report'];
test('readiness waits for real component startup before admitting a cohort', { timeout: 3000 }, async () => {
    const { createServer } = await import('node:http');
    let requests = 0;
    const server = createServer((request, response) => {
        requests++;
        response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ fixtureId: 'native-ready-fixture', backend: 'nsjail', ready: requests >= 3, checks: { api: requests >= 3 } }));
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    try {
        const deadline = performance.now() + 1500, observed = [];
        const remaining = () => { const value = deadline - performance.now(); if (value <= 0) throw Error('Overall benchmark deadline'); return value; };
        const ready = await awaitNativeReadiness(async () => (await fetch(`http://127.0.0.1:${server.address().port}/ready`)).json(), 'native-ready-fixture', remaining, value => observed.push(value));
        assert.equal(ready.ready, true);
        assert.equal(observed[0].checks.api, false);
        assert.equal(requests, 3);
    } finally { await new Promise(resolve => server.close(resolve)); }
});

test('readiness refuses another fixture and bounds a permanently unready component', async () => {
    await assert.rejects(awaitNativeReadiness(async () => ({ fixtureId: 'other', backend: 'nsjail', ready: true }), 'native-ready-fixture', () => 1000));
    const deadline = performance.now() + 25;
    await assert.rejects(awaitNativeReadiness(async () => ({ fixtureId: 'native-ready-fixture', backend: 'nsjail', ready: false }), 'native-ready-fixture', () => Math.max(0, deadline - performance.now())), /readiness|deadline/);
    assert.ok(performance.now() - deadline < 150);
});
test('bounded defaults and larger cohorts require explicit authorization', () => { assert.equal(parseArgs(args).clients, 2); for (const extra of [['--clients', '200'], ['--clients', '3'], ['--cases', '2'], ['--max-seconds', '0'], ['--generator-concurrency', '201'], ['--assert-slo']])
    assert.throws(() => parseArgs([...args, ...extra])); assert.equal(parseArgs([...args, '--clients', '200', '--authorize-isolated-load']).clients, 200); });
test('refuses production URLs and preserves all failures in denominator', () => { for (const url of ['https://cove.ac', 'http://localhost:4000', 'http://127.0.0.1', 'http://user:pw@127.0.0.1:3000'])
    assert.throws(() => loopback(url)); assert.deepEqual(summarize([{ correct: true, elapsedMs: 1 }, { correct: false, elapsedMs: 2 }], 4), { expected: 4, observed: 2, correct: 1, failed: 3, p50Ms: 1, p95Ms: 2, p99Ms: 2, maxMs: 2, allUnder5s: false }); assert.throws(() => assertSloEvidence({ stage: 'fixture-browser' })); });
test('requires owned private expiring authority and live fixture process', async () => { const dir = await mkdtemp(join(tmpdir(), 'native-authority-')), path = join(dir, 'owner.json'); try {
    const f = { version: 1, isolated: true, fixtureId: 'native-12345678', pid: process.pid, token: 'a'.repeat(40), expiresAt: Date.now() + 60000, origin: 'http://127.0.0.1:4000' };
    await writeFile(path, JSON.stringify(f), { mode: 0o600 });
    assert.equal((await loadAuthority(path)).fixtureId, f.fixtureId);
    await chmod(path, 0o644);
    await assert.rejects(loadAuthority(path));
    await chmod(path, 0o600);
    await writeFile(path, JSON.stringify({ ...f, origin: 'https://production.example' }));
    await assert.rejects(loadAuthority(path));
}
finally {
    await rm(dir, { recursive: true, force: true });
} });
test('expected FAILED grades count as correct, infrastructure and missing/mismatched cases fail', () => {
    const student = { workload: { status: 'FAILED', score: 0, caseOutcome: 'RUNTIME_ERROR' } };
    const result = { terminal: true, status: 'FAILED', score: 0, totalCount: 1, runtimeFingerprint: 'native-pinned', committed: true, caseOutcomes: ['RUNTIME_ERROR'] };
    assert.equal(matchesExpectedGrade(result, student, 1, 'native-pinned'), true);
    for (const bad of [{ status: 'ERRORED' }, { terminal: false }, { committed: false }, { caseOutcomes: ['WRONG_OUTPUT'] }, { caseOutcomes: [] }, { runtimeFingerprint: 'other' }])
        assert.equal(matchesExpectedGrade({ ...result, ...bad }, student, 1, 'native-pinned'), false);
    assert.equal(summarize([{ correct: true, elapsedMs: 5000 }], 1).allUnder5s, false);
});

test('RPC accepts fractional remaining time and aborts within the same finite deadline', { timeout: 5000 }, async () => {
    const { createServer } = await import('node:http');
    const { createFixtureRpc } = await import('./benchmark-native-classroom.mjs');
    const server = createServer((request, response) => {
        if (request.url === '/ready') response.writeHead(200, { 'Content-Type': 'application/json' }).end('{"ready":true}');
        // /stall intentionally waits for the caller's transport budget to expire.
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const clock = { now: 0.75 };
    const deadline = 5000.25;
    const rpc = createFixtureRpc({ origin: `http://127.0.0.1:${server.address().port}`, token: 'synthetic' }, () => {
        const remaining = deadline - clock.now;
        if (remaining <= 0) throw Error('Overall benchmark deadline');
        return remaining;
    });
    try {
        assert.deepEqual(await rpc('/ready'), { ready: true }); // 4999.5ms: formerly ERR_OUT_OF_RANGE.
        clock.now = deadline - 50.5;
        const started = performance.now();
        await assert.rejects(rpc('/stall'), error => error.name === 'TimeoutError');
        assert.ok(performance.now() - started < 1000, 'remaining budget must not reset to 15s');
        clock.now = deadline - 0.75;
        await assert.rejects(rpc('/stall'), error => error.name === 'TimeoutError');
        clock.now = deadline;
        await assert.rejects(rpc('/ready'), /Overall benchmark deadline/);
    } finally {
        server.closeAllConnections();
        await new Promise(resolve => server.close(resolve));
    }
});

test('the class check and longer traffic have their own limits', () => {
    const browser = [...args, '--mode', 'next-browser', '--clients', '20', '--generator-concurrency', '20', '--bursts', '5', '--authorize-isolated-load'];
    assert.equal(parseArgs([...browser, '--assert-class']).assertClass, true);
    for (const extra of [['--clients', '30'], ['--cases', '5'], ['--bursts', '4'], ['--generator-concurrency', '19'], ['--mode', 'application']])
        assert.throws(() => parseArgs([...browser, ...extra, '--assert-class']), /class check/);
    assert.equal(parseArgs([...args, '--clients', '30', '--authorize-isolated-load']).clients, 30);
    assert.equal(parseArgs([...browser, '--bursts', '60', '--burst-gap-seconds', '30', '--max-seconds', '2400']).gapSeconds, 30);
    for (const extra of [['--bursts', '6'], ['--burst-gap-seconds', '121'], ['--max-seconds', '2401']])
        assert.throws(() => parseArgs([...browser, ...extra]));
});

test('a tunnelled fixture needs no local process but must prove itself, from loopback only', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'native-tunnel-')), path = join(dir, 'owner.json');
    const key = 'b'.repeat(48), fixture = { version: 1, isolated: true, fixtureId: 'native-12345678', pid: 2 ** 22 + 12345, token: 'a'.repeat(40), proofKey: key, expiresAt: Date.now() + 60000 };
    let signWith = key, ahead = 0, replay;
    const seen = [];
    const server = createServer((request, response) => {
        seen.push(request.headers.authorization);
        const nonce = new URL(request.url, 'http://127.0.0.1').searchParams.get('nonce'), now = Date.now() + ahead;
        const body = replay ?? { fixtureId: fixture.fixtureId, now, proof: createHmac('sha256', signWith).update(`${nonce}:${fixture.fixtureId}:${now}`).digest('hex') };
        response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(body));
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    try {
        fixture.origin = `http://127.0.0.1:${server.address().port}`;
        const save = value => writeFile(path, JSON.stringify(value), { mode: 0o600 });
        await save(fixture);
        await assert.rejects(loadAuthority(path));
        const loaded = await loadAuthority(path, { tunnel: true });
        ahead = 60_000;
        const clock = await verifyFixture(loaded, () => 5000);
        assert.ok(Math.abs(clock.offsetMs - ahead) <= clock.uncertaintyMs + 2, `${clock.offsetMs} ± ${clock.uncertaintyMs}`);
        assert.ok(seen.every(header => header === undefined), 'the token must not travel before the proof');
        signWith = 'c'.repeat(48);
        await assert.rejects(verifyFixture(loaded, () => 5000), /did not prove/);
        const now = Date.now();
        replay = { fixtureId: fixture.fixtureId, now, proof: createHmac('sha256', key).update(`${'0'.repeat(32)}:${fixture.fixtureId}:${now}`).digest('hex') };
        await assert.rejects(verifyFixture(loaded, () => 5000), /did not prove/);
        await save({ ...fixture, proofKey: undefined });
        await assert.rejects(loadAuthority(path, { tunnel: true }), /prove itself/);
        await save({ ...fixture, origin: 'http://203.0.113.10:4000' });
        await assert.rejects(loadAuthority(path, { tunnel: true }), /loopback/);
    } finally { await new Promise(resolve => server.close(resolve)); await rm(dir, { recursive: true, force: true }); }
});

test('stages keep unknown values unknown and compare clocks only through the measured offset', () => {
    const worker = { queue: 12.34, slot_wait: 500, prepare: 90, execute: 40, cleanup: 5, compare: 8, commit: 30, service: 200, committedAt: 1_060_000 };
    const stages = submissionStages(worker, { acceptedMs: 81.26, visibleAt: 1_000_150 }, { offsetMs: 60_000, uncertaintyMs: 1.2 });
    assert.deepEqual(stages, { acceptedMs: 81.3, queueMs: 12.3, slotWaitMs: 500, jailStartMs: 90, executionMs: 40, jailCleanupMs: 5, comparisonMs: 8, saveMs: 30, graderMs: 200, saveToVisibleMs: 150, clockUncertaintyMs: 2 });
    assert.ok(Object.values(submissionStages(null, {}, null)).every(value => value === null));
    const summary = summarizeStages([{ stages }, { stages: { ...stages, queueMs: 40 } }, { stages: { ...stages, queueMs: 20 } }, { error: 'failed' }]);
    assert.deepEqual(summary.queueMs, { median: 20, max: 40 });
    assert.equal(summarizeStages([{ stages: submissionStages(null, {}, null) }]).queueMs, null);
});

test('one slow, wrong, late or missing student fails the class', () => {
    const evidence = change => {
        const bursts = Array.from({ length: 5 }, (_, burst) => {
            const rows = Array.from({ length: 10 }, () => ({ correct: true, elapsedMs: 1999, clickEvidence: { trusted: true, alignmentMs: 1 } }));
            return { burst, rows, summary: summarize(rows, 10), arrivalWindowMs: 250, visibleBrowser: true, commitVerified: true };
        });
        const report = { stage: 'actual-next-click-to-committed-display', options: { clients: 10, cases: 10 }, network: { rttMs: 80, mbps: 20 }, bursts };
        change?.(report);
        return () => assertClassEvidence(report);
    };
    assert.doesNotThrow(evidence());
    assert.throws(evidence(r => { r.bursts[4].rows[9].elapsedMs = 2000; }), /Burst 4: the slowest student waited 2000 ms/);
    assert.throws(evidence(r => { r.bursts[2].arrivalWindowMs = 251; }), /spread over 251 ms/);
    assert.throws(evidence(r => { r.bursts[1].arrivalWindowMs = NaN; }), /spread/);
    assert.throws(evidence(r => { r.bursts[0].rows.pop(); }), /missing/);
    assert.throws(evidence(r => { r.bursts[0].summary.correct = 9; }), /wrong/);
    assert.throws(evidence(r => { r.bursts[0].rows[3].clickEvidence = null; }), /real click/);
    assert.throws(evidence(r => { r.bursts.pop(); }), /incomplete/);
    assert.throws(evidence(r => { r.stage = 'authorized-service-admission-to-committed-read'; }), /incomplete/);
});
