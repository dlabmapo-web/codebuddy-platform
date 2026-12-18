import { describe, expect, it } from "vitest";

import {
  arduinoProject,
  composeArduinoProject,
  composeProject,
  decodeFileBundle,
  encodeFileBundle,
  exerciseProjectIssues,
  exerciseProjectSchema,
  learnerProjectFor,
  redactHiddenDiagnostics,
  sourcePathError,
  starterBundleFor,
  type ExerciseProject,
} from "./source-files.js";

const project = (overrides: Partial<ExerciseProject> = {}): ExerciseProject => ({
  version: 1,
  files: [
    { path: "main.c", content: '#include "sum.h"\nint main(void) { return sum(1, 2); }\n', readOnly: false, hidden: false, openByDefault: true },
    { path: "sum.c", content: "int sum(int a, int b) { return 0; }\n", readOnly: false, hidden: false, openByDefault: true },
    { path: "sum.h", content: "int sum(int a, int b);\n", readOnly: true, hidden: false, openByDefault: true },
    { path: "check.c", content: "int secret(void) { return 42; }\n", readOnly: false, hidden: true, openByDefault: false },
  ],
  sources: ["main.c", "sum.c", "check.c"],
  includeLearnerSources: false,
  fileTree: "CLOSED",
  ...overrides,
});

describe("file bundles", () => {
  it.each([
    [[{ path: "a.c", content: "x\n" }, { path: "b.h", content: "" }]],
    [[{ path: "a.c", content: "" }, { path: "b.c", content: "\n\n" }, { path: "c.c", content: "end" }]],
    [[{ path: "lib/one.c", content: "int x;\r\nint y;" }]],
  ])("round-trips exactly", (files) => {
    expect(decodeFileBundle(encodeFileBundle(files))).toEqual(files);
  });

  it("refuses a string that is not a bundle", () => {
    expect(decodeFileBundle("int main(void) {}")).toBeNull();
  });

  it("tolerates a carriage return on a marker line", () => {
    expect(decodeFileBundle("//@cove-file a.c\r\nint x;")).toEqual([{ path: "a.c", content: "int x;" }]);
  });
});

describe("paths", () => {
  it.each([
    ["main.c", "C", null],
    ["lib/list.h", "C", null],
    ["main.cpp", "C", "path_extension"],
    ["main.cpp", "CPP", null],
    ["sum.c", "CPP", null],
    ["-o.c", "C", "path_invalid"],
    ["../x.c", "C", "path_invalid"],
    ["./x.c", "C", "path_invalid"],
    [".hidden.c", "C", "path_invalid"],
    ["a/b/c/d/e.c", "C", "path_invalid"],
    ["has space.c", "C", "path_invalid"],
  ] as const)("%s in %s", (path, language, error) => {
    expect(sourcePathError(path, language)).toBe(error);
  });
});

describe("projects", () => {
  it("validates structure and language", () => {
    expect(exerciseProjectSchema.safeParse(project()).success).toBe(true);
    expect(exerciseProjectIssues(project(), "C")).toEqual([]);
    expect(exerciseProjectIssues(project({ sources: ["sum.h"] }), "C")).toContain("sum.h cannot be compiled");
    expect(exerciseProjectSchema.safeParse(project({ sources: ["nope.c"] })).success).toBe(false);
    const duplicate = project();
    duplicate.files.push({ ...duplicate.files[0]!, path: "MAIN.c" });
    expect(exerciseProjectSchema.safeParse(duplicate).success).toBe(false);
    const closed = project();
    for (const file of closed.files) file.openByDefault = false;
    expect(exerciseProjectSchema.safeParse(closed).success).toBe(false);
  });

  it("never shows a learner a hidden file", () => {
    const view = learnerProjectFor(project());
    expect(view.files.map((file) => file.path)).toEqual(["main.c", "sum.c", "sum.h"]);
    expect(view.files.find((file) => file.path === "sum.h")).toMatchObject({ readOnly: true, compiled: false });
    expect(starterBundleFor(project())).not.toContain("secret");
  });
});

describe("composeProject", () => {
  const learner = (files: { path: string; content: string }[]) => encodeFileBundle(files);

  it("takes editable files from the learner and fixed ones from the author", () => {
    const result = composeProject(
      project(),
      learner([
        { path: "main.c", content: "MAIN" },
        { path: "sum.c", content: "int sum(int a, int b) { return a + b; }" },
        { path: "sum.h", content: "tampered" },
      ]),
      "C",
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const content = Object.fromEntries(result.files.map((file) => [file.path, file.content]));
    expect(content["main.c"]).toBe("MAIN");
    expect(content["sum.h"]).toBe("int sum(int a, int b);\n");
    expect(content["check.c"]).toBe("int secret(void) { return 42; }\n");
    expect(result.sources).toEqual(["main.c", "sum.c", "check.c"]);
    expect(result.hiddenPaths).toEqual(["check.c"]);
  });

  it("keeps the author's text for an editable file the bundle lacks", () => {
    const result = composeProject(project(), learner([{ path: "main.c", content: "MAIN" }]), "C");
    expect(result.ok && result.files.find((file) => file.path === "sum.c")?.content).toBe(
      "int sum(int a, int b) { return 0; }\n",
    );
  });

  it("compiles a learner's own source only when the author allows it", () => {
    const files = learner([{ path: "main.c", content: "" }, { path: "extra.c", content: "int e;" }]);
    const off = composeProject(project(), files, "C");
    const on = composeProject(project({ includeLearnerSources: true }), files, "C");
    expect(off.ok && off.sources).toEqual(["main.c", "sum.c", "check.c"]);
    expect(on.ok && on.sources).toEqual(["main.c", "sum.c", "check.c", "extra.c"]);
    expect(off.ok && off.files.map((file) => file.path)).toContain("extra.c");
  });

  it.each([
    ["int main(void) {}", "bundle_invalid"],
    [encodeFileBundle([{ path: "check.c", content: "" }]), "path_reserved"],
    [encodeFileBundle([{ path: "-o.c", content: "" }]), "path_invalid"],
    [encodeFileBundle([{ path: "x.cpp", content: "" }]), "path_extension"],
    [encodeFileBundle([{ path: "SUM.c", content: "" }]), "path_duplicate"],
    [encodeFileBundle([{ path: "a.c", content: "" }, { path: "A.c", content: "" }]), "path_duplicate"],
    [encodeFileBundle([{ path: "a.c", content: "x".repeat(100_001) }]), "too_large"],
  ] as const)("refuses %#", (code, reason) => {
    expect(composeProject(project(), code, "C")).toMatchObject({ ok: false, reason });
  });

  it("refuses too many files", () => {
    const many = Array.from({ length: 30 }, (_, index) => ({ path: `f${index}.c`, content: "" }));
    expect(composeProject(project(), encodeFileBundle(many), "C")).toMatchObject({ ok: false, reason: "too_many_files" });
  });
});

describe("redactHiddenDiagnostics", () => {
  it("removes source excerpts from hidden files only", () => {
    const text = [
      "check.c: In function ‘secret’:",
      "check.c:1:30: error: ‘y’ undeclared",
      "    1 | int secret(void) { return y; }",
      "      |                              ^",
      "sum.c:1:5: error: conflicting types for ‘sum’",
      "    1 | int sum(int a, int b) { return 0; }",
      "      |     ^~~",
      "In file included from main.c:1:",
      "check.c:2:1: note: previous declaration",
      "    2 | long sum(void);",
    ].join("\n");
    const redacted = redactHiddenDiagnostics(text, ["check.c"]);
    expect(redacted).not.toContain("return y");
    expect(redacted).not.toContain("long sum");
    expect(redacted).toContain("check.c:1:30: error: ‘y’ undeclared");
    expect(redacted).toContain("    1 | int sum(int a, int b) { return 0; }");
    expect(redacted.match(/\(hidden file\)/g)).toHaveLength(2);
  });

  it("leaves text alone without hidden files", () => {
    expect(redactHiddenDiagnostics("a\n  1 | b", [])).toBe("a\n  1 | b");
  });
});

describe("Arduino sketches", () => {
  it("accepts a blank entry point and requires an exact file set", () => {
    const p = arduinoProject();
    const starter = starterBundleFor(p);
    expect(starter).toBe("//@cove-file sketch.ino\n");
    expect(composeArduinoProject(p, starter).ok).toBe(true);
    expect(composeArduinoProject(p, starter + "// 수업 📝\r\n\tsetup();").ok).toBe(true);
    for (const code of ["", "//@cove-file Sketch.ino\na", starter+"\n"+starter, starter+"\n//@cove-file invented.h\n", starter+"\0", starter+"\u0007", starter+"\uD800"]) {
      expect(composeArduinoProject(p,code).ok).toBe(false);
    }
  });

  it("uses the original header even if the learner tampers with a locked file", () => {
    const p = arduinoProject("abc");
    p.files.push({...p.files[0]!,path:"LCD.h",content:"trusted",readOnly:true});
    const code = starterBundleFor(p).replace("trusted","changed").replace("abc","new");
    expect(composeArduinoProject(p, code)).toMatchObject({ok:true, files:[{path:"sketch.ino",content:"new"},{path:"LCD.h",content:"trusted"}]});
    expect(composeArduinoProject(p, starterBundleFor(arduinoProject())).ok).toBe(false);
  });

  it.each(["foo.ino", "main.cpp", "aux.h", "sub/file.h", "bad file.h", "../x.h", ".h", "a".repeat(62)+".h"])("rejects %s", path => {
    expect(sourcePathError(path, "ARDUINO")).not.toBeNull();
  });
  it("rejects hidden, unwritable, unpinned and oversized projects", () => {
    const p = arduinoProject();
    expect(exerciseProjectIssues({...p, files:[{...p.files[0]!, readOnly:true}]}, "ARDUINO")).not.toEqual([]);
    expect(exerciseProjectIssues({...p, files:[...p.files, {...p.files[0]!,path:"a.h",hidden:true,openByDefault:false}]}, "ARDUINO")).not.toEqual([]);
    expect(exerciseProjectIssues({...p, arduinoProfile:undefined}, "ARDUINO")).not.toEqual([]);
    expect(exerciseProjectIssues(arduinoProject("x".repeat(100000)), "ARDUINO")).not.toEqual([]);
    expect(exerciseProjectIssues(arduinoProject("\u0007"), "ARDUINO")).not.toEqual([]);
    expect(exerciseProjectIssues(p, "CPP")).not.toEqual([]);
  });
});

it("composes only the chosen Java files and restores protected teacher files", () => {
  const java = project({
    files: [
      { path: "Main.java", content: "class Main {}", readOnly: true, hidden: false, openByDefault: true },
      { path: "Calc.java", content: "", readOnly: false, hidden: false, openByDefault: true },
      { path: "Hidden.java", content: "class Hidden {}", readOnly: false, hidden: true, openByDefault: false },
    ],
    sources: ["Main.java", "Calc.java", "Hidden.java"],
  });
  expect(exerciseProjectIssues(java, "JAVA")).toEqual([]);
  expect(learnerProjectFor(java).files.map(f => f.path)).toEqual(["Main.java", "Calc.java"]);
  const code = encodeFileBundle([{ path: "Main.java", content: "changed" }, { path: "Extra.java", content: "class Extra {}" }]);
  expect(composeProject(java, code, "JAVA")).toMatchObject({ ok: true, sources: java.sources, files: expect.arrayContaining([{ path: "Main.java", content: "class Main {}" }]) });
  expect(composeProject({ ...java, includeLearnerSources: true }, code, "JAVA")).toMatchObject({ ok: true, sources: [...java.sources, "Extra.java"] });
  expect(composeProject(java, encodeFileBundle([{ path: "Hidden.java", content: "" }]), "JAVA")).toMatchObject({ ok: false, reason: "path_reserved" });
  expect(composeProject(java, encodeFileBundle([{ path: "Main.java/X.java", content: "" }]), "JAVA")).toMatchObject({ ok: false, reason: "path_duplicate" });
  expect(sourcePathError("Bad.JAVA", "JAVA")).toBe("path_extension");
});

it("removes hidden Java identifiers and continuation lines while keeping learner diagnostics", () => {
  const diagnostic = "Main.java:3:12: error: privateDriver\n  symbol: privateName\nCalculator.java:2:5: error: missing semicolon\n";
  const safe = redactHiddenDiagnostics(diagnostic, ["Main.java"]);
  expect(safe).not.toMatch(/private|Main.java/);
  expect(safe).toContain("Calculator.java:2:5: error: missing semicolon");
});
