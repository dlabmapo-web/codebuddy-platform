// Real-kernel gate for sessions: the tests of one submission in one jail, each
// in a new process. Called by kernel-qualification.mjs.
//
// A check about what a test can learn from an earlier one proves something only
// if both ran in the same jail. The process id shows it: a test's process is
// numbered 2 in a new jail and one higher in each test after that.
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { basename } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

/** Everything a grade depends on, so two ways of running a test can be compared. */
const verdict = ({ outcome, stdout, stderr, termination, outputTruncated }) => ({ outcome, stdout, stderr, termination, outputTruncated });

// Match the worker's order in both halves of a verdict comparison. Running
// the reference cases concurrently on a two-CPU unit skews wall deadlines.
export async function runSeparately(engine, opening, tests) {
    const results = [];
    for (const test of tests) results.push(await engine.run({ ...opening, ...test }));
    return results;
}

// Finds a marker in the process's own readable memory, freed memory included. The
// kernel copies each page into a pipe and refuses one that is not there, so a scan
// needs no map and cannot crash. A refused copy still takes a place in the pipe
// until the next read. Its own marker must turn up, or a scan proves nothing.
const SCAN_PYTHON = `
import ctypes, os, sys
libc = ctypes.CDLL(None, use_errno=True)
libc.write.argtypes = [ctypes.c_int, ctypes.c_void_p, ctypes.c_size_t]
libc.sbrk.restype = ctypes.c_void_p
data = sys.stdin.read()
r, w = os.pipe2(os.O_NONBLOCK)
page_of = ctypes.create_string_buffer(4096)
want = b"MAR" + b"KER-"
found = set()
def scan(start, pages):
    tail = b""
    for page in range(start & ~4095, (start & ~4095) + pages * 4096, 4096):
        copied = libc.write(w, page, 4096) == 4096
        libc.read(r, page_of, 4096)
        if not copied:
            tail = b""
            continue
        block = tail + page_of.raw
        at = block.find(want)
        while at >= 0:
            mark = block[at + 7:at + 9]
            if len(mark) == 2 and mark[:1] == b"#":
                found.add(mark[1:].decode("latin1"))
            at = block.find(want, at + 1)
        tail = block[-16:]
end = libc.sbrk(0)
scan(end - 64 * 1024 * 1024, 16384)
for near in {id(object()) >> 24, id(data) >> 24, ctypes.cast(libc.write, ctypes.c_void_p).value >> 24, ctypes.addressof(ctypes.c_long()) >> 24}:
    scan((near - 1) << 24, 3 * 4096)
print(os.getpid(), sorted(found))
`;
const SCAN_C = `#include <stdio.h>
#include <string.h>
#include <stdlib.h>
#include <unistd.h>
#include <stdint.h>
#include <fcntl.h>
int ends[2]; int found[10]; static char block[4096 + 16];
static void scan(uintptr_t start, long pages) {
  for (uintptr_t page = start & ~(uintptr_t)4095; pages-- > 0; page += 4096) {
    int copied = write(ends[1], (void *)page, 4096) == 4096;
    if (read(ends[0], block, 4096) != 4096 || !copied) continue;
    for (int i = 0; i + 9 <= 4096; i++)
      if (block[i] == 'M' && block[i+1] == 'A' && block[i+2] == 'R' && block[i+3] == 'K' && block[i+4] == 'E' && block[i+5] == 'R' && block[i+6] == '-' && block[i+7] == '#')
        found[(block[i+8] - '0') % 10] = 1;
  }
}
int main(void) {
  static char data[4096]; char *heap = malloc(4096); int local;
  if (!fgets(data, sizeof data, stdin) || pipe(ends)) return 3;
  fcntl(ends[0], F_SETFL, O_NONBLOCK); fcntl(ends[1], F_SETFL, O_NONBLOCK);
  strcpy(heap, data);
  scan((uintptr_t)heap - (1 << 24), 3 * 4096);
  scan((uintptr_t)data - (1 << 20), 512);
  scan((uintptr_t)&local - (1 << 20), 512);
  scan((uintptr_t)&printf - (1 << 24), 3 * 4096);
  printf("%d", (int)getpid());
  for (int i = 0; i < 10; i++) if (found[i]) printf(" %d", i);
  printf("\\n");
}
`;
const marked = (n) => `MARKER-#${n}-${'x'.repeat(300)}\n`;

/** Programs whose verdict must be the same with and without sessions. */
const PYTHON_PROGRAMS = {
    correct: 'print(input())',
    wrong: 'print("wrong")',
    'unicode input': 'import sys; print(sys.stdin.buffer.read().decode().strip())',
    prompt: 'print(input("이름: "))',
    'end of input': 'print(input()); print(input()); print(input()); print(input())',
    'reads nothing': 'print(1)',
    'iterates input': 'import sys\nfor line in sys.stdin: print(len(line), repr(line))',
    'exit 0': 'import sys; sys.exit(0)',
    'exit None': 'import sys; sys.exit(None)',
    'exit 7': 'import sys; sys.exit(7)',
    'exit 256': 'import sys; sys.exit(256)',
    'exit -256': 'import sys; sys.exit(-256)',
    'exit True': 'import sys; sys.exit(True)',
    'exit text': 'import sys; sys.exit("bye")',
    'os._exit': 'import os; print("lost"); os._exit(3)',
    exception: 'raise ValueError("학생")',
    'exception in a function': 'def f(x):\n    return 1 / x\nprint(f(0))',
    'syntax error': 'def f(:\n    pass',
    'top-level await': 'import asyncio; await asyncio.sleep(0)',
    recursion: 'def f(n): return f(n + 1)\nf(0)',
    'deep recursion': 'import sys\nsys.setrecursionlimit(5000)\ndef f(n): return 0 if n == 0 else 1 + f(n - 1)\nprint(f(4000))',
    'a class as in lessons': 'class A:\n    def __init__(self, n): self.n = n\n    def __repr__(self): return f"A({self.n})"\nprint([A(i) for i in range(3)], __name__, __file__)',
    'standard modules': 'import math, re, json, random, datetime, collections, itertools, string\nprint(math.pi, re.sub("a", "b", "aa"), json.dumps({"a": [1, 2]}), collections.Counter("aab"), string.digits)\nrandom.seed(3); print(random.random())',
    'garbage collection': 'import gc\nclass N: pass\nfor _ in range(1000):\n    a = N(); a.a = a\nprint(gc.isenabled(), gc.get_threshold())',
    'standard error': 'import sys; print("a", file=sys.stderr); print("b")',
    'closed output': 'import sys; print("a"); sys.stdout.close()',
    'exit handler': 'import atexit; atexit.register(lambda: print("bye")); print("hi")',
    'much output': 'for i in range(20000): print(i)',
    'too much output': 'print("한" * 100000)',
    'writes a file': 'open("/tmp/a", "w").write("x"); print(open("/tmp/a").read())',
    'no file access': 'open("/persist", "w").write("x")',
    network: 'import socket; socket.socket()',
    fork: 'import os; print(os.fork())',
    thread: 'import threading; threading.Thread(target=lambda: None).start()',
    'forged control': 'import os; os.write(3, b"E")',
    'shared memory that outlives a process': 'import ctypes; ctypes.CDLL(None).shmget(7, 4096, 0o1777)',
    'prints, then uses too much memory': 'print("before")\nx = []\nwhile True: x.append(bytearray(1 << 20))',
    'prints, then never ends': 'import sys\nprint("before"); print("warning", file=sys.stderr)\nwhile True: pass',
    environment: 'import os, sys; print(sorted(os.environ), os.getuid(), os.getcwd(), sys.argv, os.path.exists("/proc"))',
};
const INPUTS = ['첫째\n', 'two\nlines\n', '', 'x'.repeat(70000) + '\n'];

// Docker gives the fixture its own PID namespace. A systemd unit shares
// /proc with unrelated jobs, so use just its delegated cgroup tree there.
export async function fixturePids(root) {
    if (root === '/sys/fs/cgroup') return new Set((await readdir('/proc')).filter(n => /^\d+$/.test(n)));
    const pids = new Set();
    async function visit(dir) {
        const members = await readFile(dir + '/cgroup.procs', 'utf8');
        for (const pid of members.match(/\d+/g) ?? []) pids.add(pid);
        for (const entry of await readdir(dir, { withFileTypes: true })) {
            if (!entry.isDirectory()) continue;
            try {
                await visit(dir + '/' + entry.name);
            } catch (error) {
                // An expired standby may disappear between listing and reading.
                if (error.code !== 'ENOENT') throw error;
            }
        }
    }
    await visit(root);
    return pids;
}

// The pool can replenish or expire between samples. Account for each current
// standby by its exact cgroup and its two PIDs, never by a fixed allowance.
export function assertIdleFixture(baseline, standby, groups, pids) {
    const expected = new Set(baseline);
    for (const jail of standby) {
        assert.ok(!jail.exited && jail.child?.pid && jail.pid, 'standby is not live');
        expected.add(String(jail.child.pid));
        expected.add(jail.pid);
    }
    assert.deepEqual(groups.sort(), standby.map(jail => basename(jail.cgroup)).sort(), 'unaccounted case groups');
    assert.deepEqual(pids, expected, 'unaccounted fixture processes');
}

/** Every part runs by default; naming some is for working on this file. */
export async function qualifySessions({ runtime, config, parts = ['isolation', 'limits', 'verdicts', 'memory', 'gcc', 'many', 'cost'] }) {
    const { NativeExecutionService, NativeExecutionClient, NsJailBackend } = runtime;
    const baseline = parts.includes('many') ? await fixturePids(config.cgroupRoot) : undefined;
    const backend = new NsJailBackend(config);
    const service = new NativeExecutionService({ ...config, backend });
    await service.listen();
    const client = (descriptor) => new NativeExecutionClient({ socketPath: config.socketPath, descriptor, lane: 'official' });
    const python = client(config.manifest.descriptor), gcc = config.manifest.gcc && client(config.manifest.gcc);
    let passed = 0;
    const limits = { memoryLimitMb: 128, outputLimitBytes: 256 * 1024 };
    /** One submission's tests. A number is a test's input; an object may also change its limit. */
    const inSession = async (engine, opening, tests) => {
        const session = await engine.session({ ...limits, ...opening });
        try {
            const results = [];
            for (const test of tests) results.push(await session.run({ timeLimitMs: 1000, ...(typeof test === 'string' ? { stdin: test } : test) }));
            return results;
        }
        finally { await session.close(); }
    };
    const py = (code, tests, extra = {}) => inSession(python, { code, ...extra }, tests);
    const outputs = (results) => results.map((r) => r.stdout.trim());
    const expect = (label, actual, expected) => { assert.deepEqual(actual, expected, label); passed++; };
    const compare = (label, alone, together) => together.forEach((r, i) => assert.deepEqual(verdict(r), verdict(alone[i]), `${label}, input ${i + 1}`));
    const edges = {};
    // Exercise the boundary both as the first test and after a light test.
    // Keep the source, inputs, limits and order identical in the reference run.
    const checkMemory = async (engine, program, label, memoryLimitMb, mb) => {
        const opening = { ...program, memoryLimitMb };
        const tests = ['light', 'edge'].map(stdin => ({ stdin, timeLimitMs: 4000 }));
        const reference = await runSeparately(engine, { ...limits, code: '', ...opening }, tests);
        const later = await inSession(engine, opening, tests);
        const first = await inSession(engine, opening, [tests[1]]);
        const key = `${label} ${mb}/${memoryLimitMb} MiB`;
        const outcomes = [reference[1], first[0], later[1]].map(r => r.outcome);
        assert.equal(reference[0].outcome, 'PASSED', key);
        assert.ok(['PASSED', 'MEMORY_LIMIT'].includes(outcomes[0]), key + ': ' + outcomes);
        compare(key + ' later: ' + outcomes, reference, later);
        compare(key + ' first: ' + outcomes, reference.slice(1), first);
        (edges[`${label} at ${memoryLimitMb} MiB`] ??= []).push({ mb, alone: outcomes[0], first: outcomes[1], later: outcomes[2] });
        passed++;
    };
    const ids = 'import os; print(os.getpid())\n';
    try {
        if (parts.includes('isolation')) {
            // The base for all that follows: ordinary tests do share a jail, one after another.
            const plain = await py(ids + 'raise SystemExit(int(input()))', ['0', '0', '7', '0']);
            expect('ordinary tests share a jail', outputs(plain), ['2', '3', '4', '5']);
            expect('an exit code belongs to its own test', plain.map((r) => r.outcome), ['PASSED', 'PASSED', 'RUNTIME_ERROR', 'PASSED']);

            // --- What a test can learn from the one before it, in the same jail.
            expect('no variable, module, environment or handler is left', outputs(await py(
                'import builtins, os, sys, __main__, signal\nprint(os.getpid(), hasattr(builtins, "left"), hasattr(__main__, "left"), "left" in sys.modules, "LEFT" in os.environ, signal.getsignal(signal.SIGTERM) == signal.SIG_DFL, sys.getrecursionlimit())\nbuiltins.left = left = 1; sys.modules["left"] = sys; os.environ["LEFT"] = "1"; signal.signal(signal.SIGTERM, lambda *a: None); sys.setrecursionlimit(99)', ['', '', ''])),
            ['2', '3', '4'].map((pid) => `${pid} False False False False True 1000`));
            const scans = outputs(await py(SCAN_PYTHON, [1, 2, 3].map((n) => ({ stdin: marked(n), timeLimitMs: 8000 }))));
            expect('a test finds its own input in memory and no earlier one', scans, ["2 ['1']", "3 ['2']", "4 ['3']"]);
            expect('no earlier output or exit code is in memory', outputs(await py(SCAN_PYTHON.replace('data = sys.stdin.read()', 'data = sys.stdin.read()\nprint(data * 50, file=sys.stderr)').replace('sorted(found))', 'sorted(found))\nsys.exit(int(data[8]))'),
                [4, 5].map((n) => ({ stdin: marked(n), timeLimitMs: 8000 })))), ["2 ['4']", "3 ['5']"]);
            const random = outputs(await py(ids + 'import random, sys, uuid\nprint(random.random(), random.getrandbits(64), uuid.uuid4())\nrandom.seed(1)', ['', '', '']));
            expect('random numbers do not follow from an earlier test', new Set(random.map((x) => x.split('\n')[1])).size, 3);
            expect('those tests shared a jail', random.map((x) => x.split('\n')[0]), ['2', '3', '4']);

            // --- A file, or any trace of one, costs the next test a new jail.
            for (const [label, touch] of [
                ['a file', 'open("/tmp/left", "w").write(data)'],
                ['a file removed again', 'open("/tmp/left", "w").write(data); os.remove("/tmp/left")'],
                ['a directory', 'os.mkdir("/tmp/d")'],
            ])
                expect(label, outputs(await py(`import os\ndata = input()\nprint(os.getpid(), sorted(os.listdir("/tmp")) if data == "9" else "")\nif data != "9": ${touch}`, ['1', '9', '9'])), ['2', '2 []', '2 []']);

            // --- What a test can reach while it runs.
            const descriptors = 'import os\nopen_ = []\nfor fd in range(3, 32):\n    try:\n        os.fstat(fd); open_.append(fd)\n    except OSError: pass\nprint(os.getpid(), open_)';
            expect('no descriptor but its own three', outputs(await py(descriptors, ['', ''])), ['2 []', '3 []']);
            expect('its input ends where its own ends', outputs(await py('import os, sys\nprint(os.getpid(), repr(sys.stdin.read()), os.read(0, 100))', ['a', 'b', 'c'])), ["2 'a' b''", "3 'b' b''", "4 'c' b''"]);
            // Each of these ends the test that tries it. The tests around it are not affected.
            const refused = {
                fork: 'os.fork()',
                'the module that forks': 'import _cove; _cove.fork()',
                'another filter': 'import _cove; _cove.confine()',
                'waiting for a child without learning of it': 'import _cove; _cove.wait(1)',
                thread: 'import _thread; _thread.start_new_thread(print, ("thread",))',
                'signal to the parent': 'os.kill(os.getppid(), 9)',
                'signal to everyone': 'os.kill(-1, 9)',
                'limits of the parent': 'import resource; resource.prlimit(1, resource.RLIMIT_CPU, (1, 1))',
                'scheduling of the parent': 'os.sched_setaffinity(1, {0})',
                'reading the scheduling of the parent': 'os.sched_getaffinity(1)',
                priority: 'os.setpriority(os.PRIO_PROCESS, 1, 5)',
                'memory of the parent': 'import ctypes; ctypes.CDLL(None).process_vm_readv(1, 0, 0, 0, 0, 0)',
                'tracing the parent': 'import ctypes; ctypes.CDLL(None).ptrace(16, 1, 0, 0)',
                'memory file': 'os.memfd_create("x")',
                'privileges through prctl': 'import ctypes; ctypes.CDLL(None).prctl(4, 1, 0, 0, 0)',
                'a program': 'os.execv("/usr/bin/env", ["env"])',
                'a message in the times of a directory': 'os.utime("/tmp", (1, 5))',
            };
            for (const [label, attack] of Object.entries(refused)) {
                const results = await py(`import os\nx = input()\nif x == "attack":\n    ${attack}\n    print("reached")\nprint(x)`, ['1', 'attack', '3']);
                expect(`${label}: outcome`, results.map((r) => r.outcome), ['PASSED', 'RUNTIME_ERROR', 'PASSED']);
                expect(`${label}: output`, outputs(results), ['1', '', '3']);
            }
            for (const forged of ['E', 'A', 'G', 'X 0\\n'])
                expect('a forged control message goes nowhere', (await py(`import os\nx = input()\nif x == "1": os.write(3, b"${forged}")\nprint(x)`, ['1', '2'])).map((r) => r.outcome), ['RUNTIME_ERROR', 'PASSED']);
        }
        if (parts.includes('limits')) {
            // --- Limits belong to one test.
            const cpu = 'import os, resource\nprint(os.getpid(), resource.getrlimit(resource.RLIMIT_CPU))\ntry:\n    resource.setrlimit(resource.RLIMIT_CPU, (50, 50))\nexcept ValueError: print("refused")';
            expect('each test has its own CPU limit and cannot raise it', outputs(await py(cpu, [{ stdin: '', timeLimitMs: 4000 }, { stdin: '', timeLimitMs: 1000 }, { stdin: '', timeLimitMs: 9000 }])),
                ['2 (5, 5)\nrefused', '3 (2, 2)\nrefused', '4 (10, 10)\nrefused']);
            const large = await py(ids + 'x = bytearray(100 * 1024 * 1024)\nx[::4096] = b"1" * len(x[::4096])\nprint(len(x))', ['', '', '', '']);
            expect('the memory of one test is no one else\'s', outputs(large), ['2', '3', '4', '5'].map((pid) => `${pid}\n104857600`));
            const chatty = await py(ids + 'print("x" * 4000)', ['', '', ''], { outputLimitBytes: 4096 });
            expect('nor is its output', chatty.map((r) => [r.outcome, r.stdout.length, r.outputTruncated]), ['2', '3', '4'].map(() => ['PASSED', 4003, undefined]));
            for (const stuck of [0, 1, 2])
                for (const [label, loop, outcome] of [['loop', 'while True: pass', 'TIME_LIMIT'], ['sleep', 'import time; time.sleep(9)', 'TIME_LIMIT'], ['memory', 'x = []\n    while True: x.append(bytearray(1 << 20))', 'MEMORY_LIMIT']]) {
                    const results = await py(`n = input()\nif n == "${stuck}":\n    ${loop}\nprint(n)`, ['0', '1', '2'].map((stdin) => ({ stdin, timeLimitMs: label === 'memory' ? 3000 : 150 })), { memoryLimitMb: 64 });
                    expect(`${label} in test ${stuck + 1} of 3`, results.map((r) => r.outcome), [0, 1, 2].map((i) => i === stuck ? outcome : 'PASSED'));
                }
            expect('the node is still healthy', (await python.health()).ready, true);
        }
        if (parts.includes('verdicts')) {
            // --- The same verdict as a jail for each test.
            for (const inputPromptPolicy of ['INCLUDE', 'IGNORE'])
                for (const [label, code] of Object.entries(PYTHON_PROGRAMS)) {
                    const timeLimitMs = label.endsWith('never ends') ? 200 : 2000;
                    const tests = INPUTS.map((stdin) => ({ stdin, timeLimitMs }));
                    const alone = await runSeparately(python, { ...limits, code, inputPromptPolicy }, tests);
                    compare(label, alone, await py(code, tests, { inputPromptPolicy }));
                    passed++;
                }
        }
        if (parts.includes('memory')) {
            for (const memoryLimitMb of [32, 128])
                for (const [shape, build] of [['one block', (mb) => `x = bytearray(${mb} << 20)`], ['many objects', (mb) => `x = [bytes(1000) for _ in range(${mb} * 1000)]`]])
                    for (let mb = memoryLimitMb - 14; mb <= memoryLimitMb; mb++) {
                        const code = `if input() == "edge": ${build(mb)}\nprint("fits")`;
                        await checkMemory(python, { code }, 'Python ' + shape, memoryLimitMb, mb);
                    }
        }
        if (gcc && parts.includes('gcc')) {
            // checkMemory increments the outer counter while this call runs.
            const gccPassed = await qualifyGccSessions({ gcc, inSession, limits, compare, outputs, checkMemory });
            passed += gccPassed;
        }
        for (const [label, sweep] of Object.entries(edges)) {
            assert.ok(sweep.some(row => row.alone === 'PASSED'), label + ' never fit');
            assert.ok(sweep.some(row => row.alone === 'MEMORY_LIMIT'), label + ' never reached the limit');
        }
        let thousand;
        if (parts.includes('many')) {
            // --- Many sessions leave nothing behind.
            const heap = () => { globalThis.gc?.(); return Math.round(process.memoryUsage().rss / 1048576); };
            const sample = async () => {
                const deadline = performance.now() + 5000;
                for (;;) {
                    await delay(50);
                    const { active, draining, quarantined, standby } = service.bank.snapshot();
                    if (active || draining || quarantined || standby !== backend.standby.length) {
                        if (performance.now() >= deadline) throw Error('The session pool did not settle');
                        continue;
                    }
                    const groups = (await readdir(config.cgroupRoot)).filter(n => n.startsWith('case-'));
                    const pids = await fixturePids(config.cgroupRoot);
                    try {
                        assertIdleFixture(baseline, backend.standby, groups, pids);
                        return { groups: groups.length, processes: pids.size, standby: backend.standby.length, rssMb: heap() };
                    } catch (error) {
                        // A standby may have turned over during the filesystem reads.
                        if (!(error instanceof assert.AssertionError) || performance.now() >= deadline) throw error;
                    }
                }
            };
            const before = await sample();
            const started = performance.now();
            let next = 0, reused = 0;
            const total = 1000;
            await Promise.all([0, 1].map(async () => {
                while (next < total) {
                    const n = next++;
                    // One in ten leaves a file, and one in fifty never ends.
                    const code = `import os\nn = int(input())\n${n % 10 === 3 ? 'open("/tmp/f", "w").write("x")\n' : ''}${n % 50 === 7 ? 'while n % 2: pass\n' : ''}print(n, os.getpid())`;
                    const results = await py(code, [2 * n, 2 * n + 1].map((i) => ({ stdin: String(i), timeLimitMs: 1000, ...(n % 50 === 7 ? { timeLimitMs: 100 } : {}) })));
                    assert.equal(results[0].stdout, `${2 * n} 2\n`);
                    assert.equal(results[1].outcome, n % 50 === 7 ? 'TIME_LIMIT' : 'PASSED');
                    if (results[1].stdout === `${2 * n + 1} 3\n`) reused++;
                }
            }));
            const seconds = (performance.now() - started) / 1000;
            const after = await sample();
            assert.ok(after.rssMb < before.rssMb + 64, `launcher memory grew from ${before.rssMb} to ${after.rssMb} MB`);
            assert.equal(reused, 880, 'every session without a file or a loop used one jail');
            assert.equal((await python.health()).ready, true);
            passed++;
            thousand = { seconds, before, after, reused };
        }
        // --- What it is for: ten short tests must cost less than half the CPU, or it is not worth its risk.
        let cost;
        if (parts.includes('cost')) {
            const cpuMs = async () => Number(/^usage_usec (\d+)$/m.exec(await readFile(`${config.cgroupRoot}/cpu.stat`, 'utf8'))[1]) / 1000;
            const code = 'n = int(input())\nprint(sum(i * i for i in range(n)))', tests = Array.from({ length: 10 }, (_, i) => String(i * 10)), submissions = 40;
            const measure = async (grade) => {
                await delay(500);
                const cpu = await cpuMs(), start = performance.now();
                for (let i = 0; i < submissions / 2; i++) await Promise.all([grade(), grade()]);
                const wallMs = (performance.now() - start) / (submissions / 2);
                await delay(500);
                return { cpuMs: Math.round((await cpuMs() - cpu) / submissions), wallMs: Math.round(wallMs) };
            };
            const alone = await measure(async () => { for (const stdin of tests) await python.run({ ...limits, code, stdin, timeLimitMs: 1000 }); });
            const session = await measure(() => py(code, tests));
            cost = { alone, session, share: Number((session.cpuMs / alone.cpuMs).toFixed(2)) };
            assert.ok(cost.share < 0.5, `ten tests in a session cost ${session.cpuMs} ms of CPU, ${alone.cpuMs} ms without`);
            passed++;
        }
        console.log(JSON.stringify({ gate: 'actual-linux-sessions', status: 'PASS', passed, parts, cost, edges, thousandSessions: thousand }));
    }
    catch (error) {
        console.error(JSON.stringify({ gate: 'actual-linux-sessions', passed, bank: service.bank.snapshot(), bankReady: service.bank.ready, gccFailure: service.options.backend.gccFailure, serviceMemoryMb: Math.round(Number(await readFile(`${config.cgroupRoot}/service/memory.current`, 'utf8').catch(() => 0)) / 1048576) }));
        throw error;
    }
    finally {
        await python.dispose(); await gcc?.dispose();
        await service.close();
    }
    assert.equal((await readdir(config.cgroupRoot)).filter((n) => n.startsWith('case-')).length, 0);
    if (baseline) assert.deepEqual(await fixturePids(config.cgroupRoot), baseline, 'processes left after closing the pool');
}

async function qualifyGccSessions({ gcc, inSession, limits, compare, outputs, checkMemory }) {
    let passed = 0;
    const expect = (label, actual, expected) => { assert.deepEqual(actual, expected, label); passed++; };
    const head = '#include <stdio.h>\n#include <stdlib.h>\n#include <string.h>\n#include <unistd.h>\n#include <signal.h>\n#include <errno.h>\n#include <fcntl.h>\n#include <sys/syscall.h>\n#include <sys/resource.h>\n#include <sys/stat.h>\n';
    const C = (body) => `${head}int main(void) {\n${body}\n}\n`;
    const built = async (code, action, language = 'C') => {
        const compiled = await gcc.compile({ language, code, leaseMs: 120_000 });
        assert.equal(compiled.status, 'COMPILED', compiled.diagnostics);
        try { return await action({ artifact: compiled.artifact, lease: compiled.lease }); }
        finally { await gcc.release(compiled.lease); }
    };
    const run = (code, tests, extra = {}) => built(code, (program) => inSession(gcc, { ...program, ...extra }, tests));
    const pid = 'printf("%d ", (int)getpid());';

    expect('C: ordinary tests share a jail', outputs(await run(C(`static int left; ${pid} printf("%d", left); left = 1; int n; return scanf("%d", &n) == 1 ? n : 0;`), ['0', '7', '0'])), ['2 0', '3 0', '4 0']);
    expect('C: a test finds its own input in memory and no earlier one', outputs(await run(SCAN_C, [1, 2, 3].map((n) => ({ stdin: marked(n), timeLimitMs: 8000 })))), ['2 1', '3 2', '4 3']);
    expect('C: a file costs the next test a new jail', outputs(await run(C(`${pid} printf("%d", access("f", F_OK)); fclose(fopen("f", "w")); return 0;`), ['', ''])), ['2 -1', '2 -1']);
    expect('C: no descriptor but its own three', outputs(await run(C(`${pid} struct stat s; for (int fd = 3; fd < 32; fd++) if (fstat(fd, &s) == 0) printf("%d ", fd); return 0;`), ['', ''])), ['2', '3']);
    for (const [label, attack] of Object.entries({
        fork: 'fork();', vfork: 'syscall(SYS_clone, 0x4111, 0, 0, 0, 0);', 'memory file': 'syscall(SYS_memfd_create, "x", 0);',
        prctl: 'syscall(SYS_prctl, 4, 1, 0, 0, 0);', 'another filter': 'syscall(SYS_seccomp, 0, 0, 0);', 'waiting for a child': 'syscall(SYS_waitid, 0, 0, 0, 4, 0);',
        'tracing the gate': 'syscall(SYS_ptrace, 16, 1, 0, 0);', 'memory of the gate': 'syscall(SYS_process_vm_readv, 1, 0, 0, 0, 0, 0);',
        'shared memory that outlives a process': 'if (syscall(SYS_shmget, 7, 4096, 01777) < 0) return 9;', 'a message queue': 'if (syscall(SYS_msgget, 7, 01777) < 0) return 9;',
        'a named message queue': 'if (syscall(SYS_mq_open, "q", O_CREAT | O_RDWR, 0777, 0) < 0) return 9;', 'a semaphore': 'if (syscall(SYS_semget, 7, 1, 01777) < 0) return 9;',
        'limits of the gate': 'struct rlimit l = {1, 1}; syscall(SYS_prlimit64, 1, RLIMIT_CPU, &l, 0);',
    })) {
        const results = await run(C(`int n = 0; if (scanf("%d", &n) == 1 && n == 2) { ${attack} puts("reached"); } printf("%d", n); return 0;`), ['1', '2', '3']);
        expect(`C, ${label}`, results.map((r) => [r.outcome, r.stdout]), [['PASSED', '1'], ['RUNTIME_ERROR', ''], ['PASSED', '3']]);
    }
    // The gate is the namespace's init: the kernel drops what the program sends it.
    expect('C: a signal does not reach the gate', outputs(await run(C(`${pid} kill(1, SIGKILL); kill(1, SIGTERM); kill(-1, SIGKILL); usleep(20000); printf("alive"); return 0;`), ['', ''])), ['2 alive', '3 alive']);
    const forged = await run(C('int n = 0; scanf("%d", &n); for (int fd = 3; fd < 32; fd++) if (write(fd, "E", 1) == 1) puts("reached"); printf("%d", n); return 0;'), ['1', '2']);
    expect('C: a forged control message goes nowhere', outputs(forged), ['1', '2']);

    const programs = {
        sum: C('int a, b; if (scanf("%d %d", &a, &b) != 2) return 3; printf("%d\\n", a + b); return 0;'),
        'segmentation fault': C('puts("before"); fflush(stdout); int *volatile p = 0; return *p;'),
        abort: C('puts("before"); fflush(stdout); abort();'),
        'division by zero': C('raise(SIGFPE); return 0;'),
        'terminates itself': C('raise(SIGTERM); return 0;'),
        'stack overflow': `${head}static int f(int n) { volatile char b[4096]; b[0] = (char)n; return f(n + 1) + b[0]; }\nint main(void) { return f(0); }\n`,
        'deep stack': `${head}static int f(int n) { volatile char b[4096]; b[0] = (char)n; return n ? f(n - 1) + b[0] : 0; }\nint main(void) { printf("%d", f(10000)); return 0; }\n`,
        'exit 255': C('return 255;'),
        'too much output': C('for (int i = 0; i < 100000; i++) puts("0123456789"); return 0;'),
        'standard error': C('fputs("wrong\\n", stderr); return 1;'),
        'too much memory': C('for (;;) { char *p = malloc(1 << 20); if (!p) return 5; memset(p, 1, 1 << 20); }'),
        loop: C('puts("before"); fflush(stdout); for (;;) ;'),
        'waits for ever': C('puts("not flushed"); sleep(9); return 0;'),
        'stops itself': C('raise(SIGSTOP); return 0;'),
        environment: `${head}extern char **environ;\nint main(int argc, char **argv) { char d[99]; for (char **e = environ; *e; e++) puts(*e); printf("%d %s %s %d", argc, argv[0], getcwd(d, 99), (int)getuid()); return 0; }\n`,
    };
    for (const [label, code] of Object.entries(programs))
        await built(code, async (program) => {
            // Keep the short deadlines for actual timeout checks. Signal
            // tests use the same one-second budget as gcc-qualification.mjs.
            const timeout = ['loop', 'waits for ever', 'stops itself'].includes(label);
            const tests = ['1 2\n', '', '한 글\n'].map((stdin) => ({ stdin, timeLimitMs: timeout ? 400 : 1000 }));
            const alone = await runSeparately(gcc, { ...limits, code: '', ...program }, tests);
            if (timeout) assert.deepEqual(alone.map(r => r.outcome), tests.map(() => 'TIME_LIMIT'), label);
            if (label === 'abort') for (const result of alone) {
                assert.equal(result.outcome, 'RUNTIME_ERROR');
                assert.deepEqual(result.termination, { signal: 'SIGABRT' });
            }
            compare(`C, ${label}`, alone, await inSession(gcc, program, tests));
            passed++;
        });
    await built('#include <iostream>\n#include <vector>\n#include <stdexcept>\nint main() { int n = 0; std::cin >> n; std::vector<int> v(4); std::cout << v.size() + n << std::endl; return v.at(n); }\n', async (program) => {
        const tests = ['1', '9', '3'].map((stdin) => ({ stdin, timeLimitMs: 1000 }));
        const alone = await runSeparately(gcc, { ...limits, code: '', ...program }, tests);
        expect('C++ exception', alone.map((r) => r.termination), [undefined, { signal: 'SIGABRT' }, undefined]);
        compare('C++', alone, await inSession(gcc, program, tests));
    }, 'CPP');
    for (const memoryLimitMb of [32, 128])
        for (let mb = memoryLimitMb - 5; mb <= memoryLimitMb; mb++)
            await built(C(`if (getchar() != 'e') return 0; char *p = malloc(${mb} << 20); if (!p) return 5; memset(p, 1, ${mb} << 20); printf("%d", p[99]); return 0;`),
                program => checkMemory(gcc, program, 'C', memoryLimitMb, mb));
    // A session whose program is gone is refused; the runtime stays healthy.
    await assert.rejects(inSession(gcc, { artifact: `sha256:${'0'.repeat(64)}`, lease: '00000000-0000-4000-8000-000000000000' }, ['']), /INVALID_REQUEST/);
    expect('C: the node is still healthy', (await gcc.health()).ready, true);
    return passed;
}
