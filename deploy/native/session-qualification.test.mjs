import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { assertIdleFixture, fixturePids, runSeparately } from './session-qualification.mjs';

test('reference cases run one at a time in input order with their own deadlines', async () => {
    const tests = [{ stdin: 'first', timeLimitMs: 400 }, { stdin: 'second', timeLimitMs: 1000 }];
    let running = false;
    const engine = { async run(request) {
        assert.equal(running, false, 'overlapping reference cases');
        running = true;
        await Promise.resolve();
        running = false;
        return request;
    } };
    assert.deepEqual(await runSeparately(engine, { code: 'example' }, tests),
        tests.map(test => ({ ...test, code: 'example' })));
});

test('the systemd session check counts only the fixture and its children', async t => {
    const base = await mkdtemp(join(tmpdir(), 'native-process-count-'));
    t.after(() => rm(base, { recursive: true, force: true }));
    const group = join(base, 'fixture.service');
    await mkdir(join(group, 'case-1', 'guest'), { recursive: true });
    await mkdir(join(group, 'service'));
    await writeFile(join(base, 'cgroup.procs'), '1\n23\n');
    await writeFile(join(group, 'cgroup.procs'), '');
    await writeFile(join(group, 'service', 'cgroup.procs'), '42\n43\n');
    await writeFile(join(group, 'case-1', 'cgroup.procs'), '57\n');
    await writeFile(join(group, 'case-1', 'guest', 'cgroup.procs'), '58\n');
    const expected = new Set(['42', '43', '57', '58']);
    assert.deepEqual(await fixturePids(group), expected);
    await writeFile(join(base, 'cgroup.procs'), '1\n23\n35\n39\n');
    assert.deepEqual(await fixturePids(group), expected);
});

test('six standbys may become seven, but every group and process must belong to one', () => {
    const baseline = new Set(['1', '2']);
    const pool = Array.from({ length: 7 }, (_, i) => ({
        cgroup: '/fixture/case-' + i, child: { pid: 10 + i }, pid: String(20 + i),
    }));
    const groups = pool.map((_, i) => 'case-' + i);
    const pids = new Set([...baseline, ...pool.flatMap(jail => [String(jail.child.pid), jail.pid])]);
    const six = new Set(pids);
    six.delete('16');
    six.delete('26');
    assertIdleFixture(baseline, pool.slice(0, 6), groups.slice(0, 6), six);
    assertIdleFixture(baseline, pool, groups, pids);
    assert.throws(() => assertIdleFixture(baseline, pool, [...groups, 'case-extra'], pids), /unaccounted case groups/);
    assert.throws(() => assertIdleFixture(baseline, pool, [...groups.slice(0, 6), 'case-other'], pids), /unaccounted case groups/);
    assert.throws(() => assertIdleFixture(baseline, pool, groups, new Set([...pids, '999'])), /unaccounted fixture processes/);
    assert.throws(() => assertIdleFixture(baseline, pool, groups, new Set([...six, '16', '999'])), /unaccounted fixture processes/);
    assert.throws(() => assertIdleFixture(baseline, [], [], pids), /unaccounted fixture processes/);
});
