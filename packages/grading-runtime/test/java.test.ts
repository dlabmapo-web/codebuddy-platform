import { test } from "node:test";
import assert from "node:assert/strict";
import { compileRequestSchema, javaCompileRequestSchema } from "../src/contract.js";
import { binaryJailConfig, compileJailConfig, JAVA_PIDS } from "../src/policy.js";
import { manifest } from "./fixtures.js";

const project = {
  language: "JAVA", leaseMs: 60000,
  files: [{ path: "Main.java", content: "class Main {}" }, { path: "Calc.java", content: "class Calc {}" }],
  sources: ["Main.java", "Calc.java"],
};

test("Java and GCC accept only their own compile requests", () => {
  assert.ok(javaCompileRequestSchema.safeParse(project).success);
  assert.ok(!compileRequestSchema.safeParse(project).success);
  assert.ok(!javaCompileRequestSchema.safeParse({ ...project, code: "class Main {}" }).success);
});

test("Java staging rejects unsafe paths, duplicate names, missing sources and compiler flags", () => {
  for (const path of ["../Main.java", "/Main.java", "-X.java", "@opts.java", "Calc.class", "main.java", "Main.java/Foo.java", "bad.java\n"]) {
    const files = [project.files[0], { path, content: "" }];
    assert.equal(javaCompileRequestSchema.safeParse({ ...project, files, sources: ["Main.java"] }).success, false, path);
  }
  for (const sources of [["Unknown.java"], ["Main.java", "Main.java"], ["-proc:full"]]) {
    assert.equal(javaCompileRequestSchema.safeParse({ ...project, sources }).success, false);
  }
});

test("Java compiler and runtime have a bounded task count and a non-executable archive", () => {
  const paths = { root: "/java", policy: "/policy", cgroup: "/case", log: "/log" };
  const compile = compileJailConfig({ ...paths, source: "/src", output: "/out" },
    manifest.resources, "JAVA", 10000, 5000, project.sources);
  assert.match(compile, /arg: "Compile" arg: "Main.java" arg: "Calc.java"/);
  const run = binaryJailConfig({ ...paths, artifact: "/jar" }, manifest.resources, 256, 2000, 10000, 5000, true);
  assert.match(run, /dst: "\/box\/main".*rw: false.*noexec: true/);
  assert.match(run, /arg: "-Xmx128m" arg: "-cp" arg: "\/box\/main" arg: "Main"/);
  for (const cfg of [compile, run]) {
    assert.ok(cfg.includes("cgroup_pids_max: " + JAVA_PIDS));
    assert.match(cfg, /clone_newnet: true/);
    assert.match(cfg, /mount_proc: false/);
  }
});
