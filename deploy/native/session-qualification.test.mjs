import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fixtureProcesses } from './session-qualification.mjs';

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
    assert.equal(await fixtureProcesses(group), 4);
    await writeFile(join(base, 'cgroup.procs'), '1\n23\n35\n39\n');
    assert.equal(await fixtureProcesses(group), 4);
});
