// Real-kernel gate; all execution goes through NativeExecutionService + NsJailBackend.
import assert from 'node:assert/strict';
import { readFile, readdir, rm, rmdir, writeFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
const [artifact, path, mode] = process.argv.slice(2), config = JSON.parse(await readFile(path, 'utf8'));
const runtime = await import(pathToFileURL(artifact + '/worker/node_modules/@cove/grading-runtime/dist/index.js'));
const { NativeExecutionService, NativeExecutionClient, NsJailBackend, standbyBackstopMs } = runtime;
const client = new NativeExecutionClient({ socketPath: config.socketPath, descriptor: config.manifest.descriptor, lane: 'official' });
const run = (code, extra = {}) => client.run({ code, stdin: '', memoryLimitMb: 128, timeLimitMs: 1000, outputLimitBytes: 1024, ...extra });
// The checks read the toolchains. With an empty disk cache those files count as
// memory of this group, and the launcher then refuses to start another language.
// A real grader starts in a new group. A lower limit makes the kernel give the
// files back at once.
async function forgetReadFiles() {
    try {
        const [, group] = (await readFile('/proc/self/cgroup', 'utf8')).match(/^0::(.*)$/m);
        const limit = `/sys/fs/cgroup${group}/memory.high`, usual = (await readFile(limit, 'utf8')).trim();
        try { await writeFile(limit, String(384 * 1024 * 1024)); } finally { await writeFile(limit, usual); }
    }
    catch (error) { console.error('File cache was not released: ' + error.message); }
}
let service, child, passed = 0;
try {
    // A launcher killed during a single case, and then during a session.
    if (mode === '--crash') for (const inSession of [false, true]) {
        if (inSession) await forgetReadFiles();
        child = spawn(process.execPath, [artifact + '/worker/node_modules/@cove/grading-runtime/dist/main.js', path], { stdio: ['ignore', 'inherit', 'inherit'] });
        for (let i = 0;; i++) {
            try {
                assert.equal((await client.health()).ready, true);
                break;
            }
            catch (error) {
                if (i > 100)
                    throw error;
                await delay(100);
            }
        }
        const started = 'open("/tmp/native-crash-started","w").write("started"); import time; time.sleep(60)';
        // In a session, the second test of a shared jail is the one that is running.
        const secondTest = async () => {
            const session = await client.session({ code: `if input() == "2": ${started}`, memoryLimitMb: 128 });
            assert.equal((await session.run({ stdin: '1', timeLimitMs: 2000 })).outcome, 'PASSED');
            return session.run({ stdin: '2', timeLimitMs: 2000 });
        };
        const running = inSession ? secondTest() : run(started, { timeLimitMs: 2000 });
        void running.catch(() => { });
        const groups = async () => (await readdir(config.cgroupRoot)).filter(n => n.startsWith('case-'));
        for (let i = 0; !(await groups()).length; i++) {
            if (i > 100)
                throw Error('No actual case');
            await delay(20);
        }
        // A marker written by this known fixture source proves GO and source execution,
        // rather than merely observing a group during slow namespace/bootstrap startup.
        let runningPid;
        const markerDeadline = performance.now() + 15000;
        while (!runningPid) {
            for (const group of await groups())
                for (const entry of await readdir(config.cgroupRoot + '/' + group, { withFileTypes: true }))
                    if (entry.isDirectory()) {
                        const leaf = config.cgroupRoot + '/' + group + '/' + entry.name;
                        const pids = (await readFile(leaf + '/cgroup.procs', 'utf8')).trim().split(/\s+/).filter(Boolean);
                        for (const pid of pids) {
                            try {
                                if (await readFile('/proc/' + pid + '/root/tmp/native-crash-started', 'utf8') === 'started')
                                    runningPid = pid;
                            }
                            catch (error) {
                                if (error.code !== 'ENOENT')
                                    throw error;
                            }
                        }
                    }
            if (performance.now() > markerDeadline)
                throw Error('Known fixture source never proved running before crash');
            if (!runningPid)
                await delay(10);
        }
        console.log(JSON.stringify({ gate: 'crash-execution-marker', status: 'PASS', sourceReachedExecution: true }));
        child.kill('SIGKILL');
        await assert.rejects(running);
        // The running case claimed a standby: with the unit still up, its supervisor's
        // own time limit is what ends learner code that outlives the launcher.
        const end = performance.now() + standbyBackstopMs() + 5000;
        while (true) {
            if ((await Promise.all((await groups()).map(g => readFile(config.cgroupRoot + '/' + g + '/cgroup.events', 'utf8')))).every(s => /^populated 0$/m.test(s)))
                break;
            if (performance.now() > end)
                throw Error('Crash leaked processes');
            await delay(100);
        }
        assert.ok((await groups()).length > 0);
        await assert.rejects(new NsJailBackend(config).prepare(), /Stale case cgroup|unaccounted allocations/);
        console.log(JSON.stringify({ gate: `actual-linux-crash${inSession ? '-session' : ''}`, status: 'PASS', staleEvidence: await groups() }));
        // The next launcher starts clean, as in a new container.
        for (const group of await groups()) {
            const path = config.cgroupRoot + '/' + group;
            for (const entry of await readdir(path, { withFileTypes: true })) if (entry.isDirectory()) await rmdir(path + '/' + entry.name);
            await rmdir(path);
        }
        await rm(config.socketPath, { force: true });
    }
    else {
        service = new NativeExecutionService({ ...config, backend: new NsJailBackend(config) });
        await service.listen();
        // The pool fills right after readiness: the first case claims a verified
        // standby whose 32 MiB idle cap is raised to the authored limit before GO.
        // The launcher reports the hit; timing alone proves nothing.
        let warm;
        for (let attempt = 1; ; attempt++) {
            warm = await run('x = bytearray(200 * 1024 * 1024); print(len(x))', { memoryLimitMb: 256, timeLimitMs: 1500 });
            if (warm.timings.prewarmed) break;
            if (attempt === 3) throw Error('Ready pool never supplied a prewarmed jail');
            await delay(1000);
        }
        assert.equal(warm.outcome, 'PASSED');
        assert.equal(warm.stdout, '209715200\n');
        passed++;
        // One pool serves every exercise, so each claim applies its own limits:
        // a smaller memory allowance and a CPU rlimit the learner cannot raise.
        const small = await run('x = bytearray(200 * 1024 * 1024)', { memoryLimitMb: 64, timeLimitMs: 1000 });
        assert.equal(small.outcome, 'MEMORY_LIMIT');
        const limit = await run('import resource\nprint(resource.getrlimit(resource.RLIMIT_CPU))\ntry:\n resource.setrlimit(resource.RLIMIT_CPU, (100, 100))\nexcept ValueError:\n print("refused")', { timeLimitMs: 2500 });
        assert.equal(limit.stdout, '(4, 4)\nrefused\n');
        // A case longer than the pool serves gets its own jail and its own backstop.
        const long = await run('import resource\nprint(resource.getrlimit(resource.RLIMIT_CPU))', { timeLimitMs: 10001 });
        assert.equal(long.timings.prewarmed, false);
        assert.equal(long.stdout, '(12, 12)\n');
        passed++;
        // Cancellation right after the request is prompt and releases capacity,
        // rather than waiting out the startup deadline.
        const early = new AbortController(), cancelStarted = performance.now();
        const cancelling = run('print(1)', { signal: early.signal, memoryLimitMb: 96, timeLimitMs: 1100 });
        setTimeout(() => early.abort(), 5);
        await assert.rejects(cancelling);
        const cancelMs = performance.now() - cancelStarted;
        assert.ok(cancelMs < 3000, `startup cancellation took ${cancelMs} ms`);
        for (let i = 0; (await client.health()).active + (await client.health()).draining > 0; i++) {
            if (i > 50) throw Error('Cancelled startup kept capacity');
            await delay(20);
        }
        assert.equal((await client.health()).ready, true);
        passed++;
        // Mixed memory/time certificates share one pool; every result stays correct.
        const profiles = [[32, 1000], [64, 1200], [128, 1500], [256, 1000]];
        let mixedHits = 0;
        for (let round = 0; round < 3; round++)
            for (const [memoryLimitMb, timeLimitMs] of profiles) {
                const results = await Promise.all([0, 1].map(i => run(`print(${memoryLimitMb}+${i})`, { memoryLimitMb, timeLimitMs })));
                results.forEach((r, i) => { assert.equal(r.outcome, 'PASSED'); assert.equal(r.stdout, `${memoryLimitMb + i}\n`); if (r.timings.prewarmed) mixedHits++; });
            }
        assert.ok(mixedHits >= 12, `mixed certificates claimed only ${mixedHits}/24 prewarmed jails`);
        passed++;
        // CPU-bound cases running beside warm-up must not lose their wall allowance:
        // 300 ms of CPU inside a 1000 ms limit, two at once, repeatedly.
        const busy = 'import time\nt = time.process_time()\nwhile time.process_time() - t < 0.3: pass\nprint("done")';
        const contentionWallMs = [];
        for (let round = 0; round < 5; round++)
            for (const r of await Promise.all([0, 1].map(() => run(busy, { memoryLimitMb: 128, timeLimitMs: 1000 })))) {
                assert.equal(r.outcome, 'PASSED', 'CPU-bound case lost its wall allowance during warm-up');
                contentionWallMs.push(r.runtimeMs);
            }
        passed++;
        console.log(JSON.stringify({ gate: 'standby-behaviour', status: 'PASS', warmStartupMs: warm.timings.startupMs, cancelMs, mixedHits, mixedRuns: 24, contentionWallMs }));
        const check = async (code, expected, extra = {}) => { const result = await run(code, extra); for (const [key, value] of Object.entries(expected))
            assert.equal(result[key], value, code); assert.ok(result.timings && result.timings.cleanupMs >= 0); passed++; };
        await check('print(input("이름: "))', { stdout: '이름: 학생\n', outcome: 'PASSED' }, { stdin: '학생\n' });
        await check('print(input("이름: "))', { stdout: '학생\n' }, { stdin: '학생\n', inputPromptPolicy: 'IGNORE' });
        for (const code of ['import sys; sys.exit(None)', 'import sys; sys.exit(0)'])
            await check(code, { outcome: 'PASSED' });
        for (const code of ['import sys; sys.exit(7)', 'import sys; sys.exit(256)', 'import sys; sys.exit(-256)', 'import sys; sys.exit(True)', 'raise Exception("student")', 'import asyncio; await asyncio.sleep(0)', 'open("/persist","w").write("x")', 'import socket; socket.socket()', 'import socket; socket.socket(socket.AF_UNIX)', 'import os; os.fork()', 'import threading; threading.Thread(target=lambda:None).start()', 'import os; os.write(3,b"forged")'])
            await check(code, { outcome: 'RUNTIME_ERROR' });
        await check('import os; print(sorted(os.environ)); print(os.getuid())', { stdout: "['HOME', 'LANG', 'LC_ALL', 'PATH']\n65534\n" });
        await check('import os; print(os.path.exists("/proc"),os.path.exists("/run"),os.path.exists("/etc/shadow"))', { stdout: 'False False False\n' });
        await check('while True: pass', { outcome: 'TIME_LIMIT' }, { timeLimitMs: 50 });
        await check('import time; time.sleep(10)', { outcome: 'TIME_LIMIT' }, { timeLimitMs: 50 });
        await check('x=[]\nwhile True: x.append(bytearray(10*1024*1024))', { outcome: 'MEMORY_LIMIT' }, { memoryLimitMb: 32, timeLimitMs: 2000 });
        const flood = await run('print("한"*10000)', { outputLimitBytes: 100 });
        assert.ok(flood.outputTruncated && Buffer.byteLength(flood.stdout) <= 100);
        passed++;
        await run('open("/tmp/private","w").write("first")');
        await check('import os; print(os.path.exists("/tmp/private"))', { stdout: 'False\n' });
        // All classes through 512 MiB exercise authored reservations; short valid programs only.
        for (const memoryLimitMb of [32, 64, 128, 256, 512])
            await check('print(1)', { stdout: '1\n', outcome: 'PASSED' }, { memoryLimitMb });
        for (const cohort of [1, 2, 4]) {
            const results = await Promise.all(Array.from({ length: cohort }, (_, i) => run(`print(${i})`)));
            results.forEach((r, i) => assert.equal(r.stdout, i + '\n'));
            passed++;
        }
        const controller = new AbortController(), running = run('while True: pass', { signal: controller.signal, timeLimitMs: 5000 });
        setTimeout(() => controller.abort(), 100);
        await assert.rejects(running);
        await delay(300);
        assert.equal((await client.health()).active, 0);
        passed++;
        // Idle standbys legitimately hold case groups until the service releases them.
        await service.close();
        service = undefined;
        assert.equal((await readdir(config.cgroupRoot)).filter(n => n.startsWith('case-')).length, 0);
        passed++;
        // Without a pool every case starts its own jail; the same limits apply before GO.
        await forgetReadFiles();
        service = new NativeExecutionService({ ...config, backend: new NsJailBackend({ ...config, standbyPerSlot: 0 }) });
        await service.listen();
        const cold = await run('x = bytearray(200 * 1024 * 1024); print(len(x))', { memoryLimitMb: 256, timeLimitMs: 1500 });
        assert.equal(cold.timings.prewarmed, false);
        assert.equal(cold.stdout, '209715200\n');
        assert.equal((await run('x = bytearray(200 * 1024 * 1024)', { memoryLimitMb: 64 })).outcome, 'MEMORY_LIMIT');
        await service.close();
        service = undefined;
        assert.equal((await readdir(config.cgroupRoot)).filter(n => n.startsWith('case-')).length, 0);
        passed++;
        console.log(JSON.stringify({ gate: 'cold-start', status: 'PASS', coldStartupMs: cold.timings.startupMs }));
        // Sessions start a new launcher too. Leave room for its full compiler
        // store before it checks readiness, just as for the GCC and Java suites.
        await forgetReadFiles();
        await (await import('./session-qualification.mjs')).qualifySessions({ runtime, config });
        await forgetReadFiles();
        if (config.manifest.gcc)
            await (await import('./gcc-qualification.mjs')).qualifyGcc({ runtime, config });
        await forgetReadFiles();
        if (config.manifest.java)
            await import('./java-qualification.mjs');
        console.log(JSON.stringify({ gate: 'actual-linux-containment', status: 'PASS', passed, descriptor: config.manifest.descriptor }));
    }
}
catch (error) {
    console.error(JSON.stringify({ gate: 'actual-linux-native', status: 'UNSUPPORTED_OR_FAILED', passed, error: String(error), startupLog: error?.cause?.startupLog, startupStderr: error?.cause?.startupStderr, supervisorExit: error?.cause?.supervisorExit }));
    process.exitCode = 78;
}
finally {
    child?.kill('SIGKILL');
    await client.dispose();
    await service?.close();
}
