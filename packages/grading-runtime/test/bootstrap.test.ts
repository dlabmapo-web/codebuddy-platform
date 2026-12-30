import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import type { Duplex } from "node:stream";
import { fileURLToPath } from "node:url";
import { mkdtemp, rm, writeFile, symlink, chmod } from "node:fs/promises";
import { rootfsDigest } from "../src/identity.js";
import { guestRequest } from "../src/launcher.js";
const bootstrap = fileURLToPath(
  new URL("../guest/bootstrap.py", import.meta.url),
);
/**
 * The jail's `_cove` module needs Linux. These tests are about the bootstrap's
 * own order and meaning, so a stand-in forks without confining anything and
 * gives test N the harness's file descriptor 3 + N as its stdin. Real jails
 * check the confinement itself (deploy/native).
 */
const STAND_IN = `
import os, sys
cove = type(sys)("_cove")
forks = 0
def fork():
    global forks
    forks += 1
    child = os.fork()
    if not child:
        os.dup2(3 + forks, 0)
    return child
cove.confine = lambda: None
cove.fork = fork
cove.wait = lambda child: os.waitpid(child, 0) and None
cove.reap = lambda child: None
sys.modules["_cove"] = cove
with open(sys.argv[1], encoding="utf-8") as file:
    source = file.read()
exec(compile(source, sys.argv[1], "exec"), {"__name__": "__main__"})
`;
const python = ["-I", "-B", "-u", "-c", STAND_IN, bootstrap];
/** Trusted synthetic semantic test only: never used for learner execution/containment. */
async function guest(code: string, stdin = "", inputPromptPolicy: "INCLUDE" | "IGNORE" = "INCLUDE", timeLimitMs = 1000) {
  const child = spawn("python3", python, {
    stdio: ["pipe", "pipe", "pipe", "pipe"],
  });
  let stdout = "",
    stderr = "";
  child.stdout.on("data", (b) => (stdout += b));
  child.stderr.on("data", (b) => (stderr += b));
  const gate = child.stdio[3] as Duplex;
  // The launcher's order: ready, then the request, the limit acknowledgement, GO.
  let control = "";
  gate.on("data", (b) => {
    control += b;
    if (control === "R")
      child.stdin.end(guestRequest({ code, stdin, inputPromptPolicy, timeLimitMs, memoryLimitMb: 128 }));
    else if (control === "RA") gate.end("G");
  });
  const exit = await new Promise<number | null>((resolve, reject) => {
    child.once("error", reject);
    child.once("close", (code) => resolve(code));
  });
  return { stdout, stderr, exit };
}
test("bootstrap preserves Unicode, prompt policy, binary stdin and normal exits", async () => {
  assert.deepEqual(await guest('print(input("이름: "))', "학생\n"), {
    stdout: "이름: 학생\n",
    stderr: "",
    exit: 0,
  });
  assert.deepEqual(await guest('print(input("이름: "))', "학생\n", "IGNORE"), {
    stdout: "학생\n",
    stderr: "",
    exit: 0,
  });
  assert.equal(
    (
      await guest(
        "import sys; print(sys.stdin.buffer.read().decode())",
        "bytes",
      )
    ).stdout,
    "bytes\n",
  );
  for (const code of ["import sys; sys.exit(0)", "import sys; sys.exit(None)"])
    assert.equal((await guest(code)).exit, 0);
  assert.notEqual((await guest("import sys; sys.exit(7)")).exit, 0);
});
test("bootstrap closes trusted gate before source can forge control or execute", async () => {
  const r = await guest(
    'import os\ntry:\n os.write(3,b"fake ready")\nexcept OSError:\n print("closed")\nprint("{\\"ready\\":true}")',
  );
  assert.equal(r.exit, 0);
  assert.equal(r.stdout, 'closed\n{"ready":true}\n');
  const syntax = await guest("await missing()");
  assert.notEqual(syntax.exit, 0);
  assert.match(syntax.stderr, /SyntaxError/);
  const positive = await guest(
    'import asyncio; await asyncio.sleep(0); print("ok")',
  );
  assert.notEqual(positive.exit, 0);
  assert.match(positive.stderr, /SyntaxError/);
});
test("Python and Node canonical rootfs digests agree and include symlink/mode changes", async () => {
  const dir = await mkdtemp("/tmp/cove-tree-");
  try {
    await writeFile(`${dir}/hello`, "한글");
    await symlink("hello", `${dir}/link`);
    const script = fileURLToPath(
      new URL("../guest/tree-digest.py", import.meta.url),
    );
    const digest = spawn("python3", ["-B", script, dir]);
    let stdout = "";
    digest.stdout.on("data", (b) => (stdout += b));
    await new Promise<void>((resolve, reject) => {
      digest.once("error", reject);
      digest.once("close", (code) =>
        code === 0 ? resolve() : reject(new Error("tree digest failed")),
      );
    });
    const first = await rootfsDigest(dir);
    assert.equal(stdout.trim(), first);
    await chmod(`${dir}/hello`, 0o600);
    assert.notEqual(await rootfsDigest(dir), first);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("IGNORE keeps input positional-only argument errors and script filename", async () => {
  for (const code of ["input(prompt='x')", "input('x','y')"])
    assert.match((await guest(code, "value\n", "IGNORE")).stderr, /TypeError/);
  assert.equal((await guest("print(__file__)")).stdout, "main.py\n");
});

test("SystemExit integer wrapping and monkeypatched builtins preserve failure", async () => {
  for (const value of ["256", "-256", "True", "7", "10**100"])
    assert.notEqual((await guest(`import sys; sys.exit(${value})`)).exit, 0);
  for (const value of ["0", "None", "False"])
    assert.equal((await guest(`import sys; sys.exit(${value})`)).exit, 0);
  const mutated = await guest(
    "import sys, builtins\nbuiltins.SystemExit = RuntimeError\nbuiltins.int = lambda *args: 0\nbuiltins.isinstance = lambda *args: True\nsys.exit(256)",
  );
  assert.notEqual(mutated.exit, 0);
});

test("bootstrap lowers the CPU-time rlimit to the case before acknowledging", async () => {
  const result = await guest(
    "import resource; print(resource.getrlimit(resource.RLIMIT_CPU))",
    "",
    "INCLUDE",
    2500,
  );
  assert.deepEqual(result, { stdout: "(4, 4)\n", stderr: "", exit: 0 });
  const raised = await guest(
    "import resource\ntry:\n resource.setrlimit(resource.RLIMIT_CPU, (100, 100))\nexcept ValueError:\n print('refused')",
  );
  assert.equal(raised.stdout, "refused\n");
});
test("bootstrap refuses a malformed request before any source runs", async () => {
  for (const request of [
    Buffer.from('{"code":"print(1)","stdin":""}'),
    Buffer.from("cove-request-1 8 0 INCLUDE 1000\nprint(1)extra"),
    Buffer.from("cove-request-1 8 0 SOMETIMES 1000\nprint(1)"),
  ]) {
    const child = spawn("python3", python, { stdio: ["pipe", "pipe", "pipe", "pipe"] });
    let stdout = "";
    child.stdout.on("data", (b) => (stdout += b));
    (child.stdio[3] as Duplex).once("data", () => child.stdin.end(request));
    const exit = await new Promise<number | null>((resolve) => child.once("close", resolve));
    assert.equal(exit, 125);
    assert.equal(stdout, "");
  }
});
test("bootstrap no longer imports json or types for every case", async () => {
  assert.equal((await guest("import sys; print('json' in sys.modules, 're' in sys.modules)")).stdout, "False False\n");
});
test("learner globals belong to the registered __main__ without bootstrap state", async () => {
  const result = await guest(
    "x = 7\nimport __main__\nprint(__main__.x)\nprint(__main__.__dict__ is globals())\nprint(hasattr(__main__, 'run_script'), hasattr(__main__, 'payload'))",
  );
  assert.deepEqual(result, {
    stdout: "7\nTrue\nFalse False\n",
    stderr: "",
    exit: 0,
  });
});
test("learner-defined dataclasses can be pickled through registered __main__", async () => {
  const result = await guest(
    "import pickle\nfrom dataclasses import dataclass\n@dataclass\nclass Example:\n value: int\nx = Example(7)\nrestored = pickle.loads(pickle.dumps(x))\nprint(restored.value, type(restored) is Example)",
  );
  assert.deepEqual(result, { stdout: "7 True\n", stderr: "", exit: 0 });
});

/** The launcher's side of a session, one byte at a time, without a jail. */
async function sessionOf(code: string, tests: { stdin: string; timeLimitMs?: number }[]) {
  const child = spawn("python3", python, {
    stdio: ["pipe", "pipe", "pipe", "pipe", ...tests.map(() => "pipe" as const)],
  });
  let stdout = "", stderr = "", control = "";
  child.stdout.on("data", (b) => (stdout += b));
  child.stderr.on("data", (b) => (stderr += b));
  const gate = child.stdio[3] as Duplex;
  let wanted: { length: number; resolve: () => void } | undefined;
  gate.on("data", (b) => {
    control += b;
    if (wanted && control.length >= wanted.length) wanted.resolve();
  });
  const says = (bytes: string) => {
    const length = control.length + bytes.length;
    return new Promise<void>((resolve) => { wanted = { length, resolve }; });
  };
  const closed = new Promise<number | null>((resolve) => child.once("close", resolve));
  let said = says("RS");
  child.stdin.end(`cove-session-1 ${Buffer.byteLength(code)} INCLUDE\n${code}`);
  await said;
  for (const [index, { stdin, timeLimitMs = 1000 }] of tests.entries()) {
    said = says("C"); gate.write("T"); await said;
    said = says("A"); gate.write("I");
    (child.stdio[4 + index] as Duplex).end(`cove-test-1 ${Buffer.byteLength(stdin)} ${timeLimitMs}\n${stdin}`);
    await said;
    said = says("E"); gate.write("G"); await said;
  }
  gate.end();
  return { stdout, stderr, control, exit: await closed };
}
test("a session runs the program anew for each test and tells only that it ended", async () => {
  const r = await sessionOf(
    "import builtins, sys\nprint(input(), hasattr(builtins, 'left'), 'random' in sys.modules, 'gc' in sys.modules)\nbuiltins.left = 1\nimport random\nsys.exit(int(input()))",
    [{ stdin: "하나\n0\n" }, { stdin: "two\n7\n" }, { stdin: "three\n0\n" }],
  );
  assert.equal(r.stdout, "하나 False False False\ntwo False False False\nthree False False False\n");
  assert.equal(r.control, "RS" + "CAE".repeat(3));
  assert.equal(r.exit, 0);
});
test("each test of a session has its own input, CPU limit and __main__", async () => {
  const code = "import resource, sys, __main__\nprint(resource.getrlimit(resource.RLIMIT_CPU)[0], len(sys.stdin.read()), hasattr(__main__, 'seen'), hasattr(__main__, 'next_test'))\nseen = 1";
  const r = await sessionOf(code, [{ stdin: "abc", timeLimitMs: 4000 }, { stdin: "", timeLimitMs: 1000 }, { stdin: "x".repeat(200_000), timeLimitMs: 2500 }]);
  assert.equal(r.stderr, "");
  assert.equal(r.stdout, "5 3 False False\n2 0 False False\n4 200000 False False\n");
});
