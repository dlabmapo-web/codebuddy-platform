import { java } from "../../../grading-runtime/test/fixtures.js";
import { compileInputFor } from "./compile-input.js";
import { encodeFileBundle } from "@cove/shared";
import { describe, expect, it } from "vitest";
import { legacyCaseGrading, type NativeGccDescriptor } from "@cove/shared";
import { runExerciseFor, runSnapshotFor, sampleInputPromptPolicy, sampleSnapshotFor } from "./sample-check-snapshot.js";
import type { ExerciseGradingSource } from "./grading-profile.js";

const sample = { ...legacyCaseGrading, input: "6", expectedOutput: "4", visibility: "SAMPLE" as const, label: null };
const exercise: ExerciseGradingSource = {
  gradingMode: "LEGACY_STDIO", gradingSemanticVersion: "legacy-v1",
  totalTimeLimitMs: null, comparatorTimeLimitMs: null,
  continuationPolicy: "LEGACY_STOP_ON_RESOURCE", exitStatusPolicy: "FAIL_ON_RUNTIME_ERROR",
  materialMaximumHundredths: null, materialScorePolicy: null,
  timeLimitMs: 3000, memoryLimitMb: 256,
  testCases: [sample, { ...sample, visibility: "HIDDEN", input: "PRIVATE_INPUT", expectedOutput: "PRIVATE_EXPECTED" }],
};

describe("legacy sample admission snapshot", () => {
  it("freezes Submit's execution limits and only the selected public case", () => {
    const result = sampleSnapshotFor(exercise, sample, "print(4)", "0.27.5");
    expect(result).toMatchObject({ gradingMode: "LEGACY_STDIO", engineVersion: "pyodide-0.27.5", memoryLimitMb: 256, testCase: { caseLimitMs: 3000, input: "6", expectedOutput: "4" } });
    expect(JSON.stringify(result)).not.toContain("PRIVATE_");
    expect(result).not.toHaveProperty("policy");
  });
  it("refuses hidden selections and invalid legacy definitions", () => {
    expect(sampleSnapshotFor(exercise, exercise.testCases[1]!, "", "0.27.5")).toBeNull();
    expect(sampleSnapshotFor({ ...exercise, gradingSemanticVersion: "future" }, sample, "", "0.27.5")).toBeNull();
    expect(sampleSnapshotFor({ ...exercise, testCases: [{ ...sample, weight: 2 }] }, sample, "", "0.27.5")).toBeNull();
  });
});

const digest = `sha256:${"1".repeat(64)}`;
const gcc: NativeGccDescriptor = {
  schemaVersion: 1,
  engine: "native-gcc",
  gccVersion: "12.2.0",
  architecture: "arm64",
  toolchainRootfsDigest: digest,
  runRootfsDigest: digest,
  packageManifestDigest: digest,
  compile: { C: { argv: ["/usr/bin/gcc-12"] }, CPP: { argv: ["/usr/bin/g++-12"], pchDigest: digest } },
  nsjailRevision: "d8415bc8eea43cdd413daba25af63127019a1189",
  nsjailBinaryDigest: digest,
  sandboxPolicyVersion: "nsjail-gcc-v1",
  compilePolicyDigest: digest,
  runPolicyDigest: digest,
  execGateDigest: digest,
  comparator: { engine: "pyodide", version: "0.27.5", packageDigest: digest, semanticsVersion: "cove-python-comparator-v1" },
};
describe('manual compiled Run', () => {
  it.each(['C','CPP'] as const)('executes %s with no authored tests or automatic grading profile',language=>{
    const source={...exercise,language,submissionPolicy:'MANUAL_REVIEW' as const,testCases:[]};
    const selected=runExerciseFor(source,'student input');
    expect(selected.testCases).toHaveLength(1);
    expect(source.testCases).toHaveLength(0);
    const snapshot=runSnapshotFor(source,'student input','student code','0.27.5',gcc);
    expect(snapshot).toMatchObject({run:true,language,gradingSemanticVersion:'elice-v1',testCase:{input:'student input',expectedOutput:''}});
    expect(sampleInputPromptPolicy(snapshot!)).toBe('INCLUDE');
  });
  it('keeps refusing invalid automatic profiles',()=>{
    expect(runSnapshotFor({...exercise,language:'C',testCases:[]},'','','0.27.5',gcc)).toBeNull();
  });
});

describe("Java Run and Test", () => {
  const source = { ...runExerciseFor({ ...exercise, submissionPolicy: "MANUAL_REVIEW", language: "JAVA" }, "6"),
    submissionPolicy: "AUTOMATIC" as const, testCases: exercise.testCases };
  it("requires a Java runtime, freezes the public case and refuses cross-runtime replays", () => {
    expect(sampleSnapshotFor(source, sample, "code", "", gcc)).toBeNull();
    expect(runSnapshotFor(source, "", "code", "", gcc)).toBeNull();
    expect(sampleSnapshotFor(source, source.testCases[1]!, "code", "", java)).toBeNull();
    const check = sampleSnapshotFor(source, sample, "class Main {}", "", java)!;
    expect(check).toMatchObject({ language: "JAVA", policy: { version: 7, runtime: java }, testCase: { input: "6" } });
    expect(JSON.stringify(check)).not.toContain("PRIVATE_");
    expect(sampleInputPromptPolicy({ ...check, executionRuntimeSnapshot: gcc })).toBeNull();
    expect(sampleInputPromptPolicy({ ...check, language: "CPP" })).toBeNull();
    expect(compileInputFor("JAVA", check.code, "policy" in check ? check.policy : null, "C prelude")).toMatchObject({
      request: { language: "JAVA", code: "class Main {}" },
    });
  });

  it("builds identical sources, restores locked files and excludes unselected Java from the compiler list", () => {
    const files = ["Main.java", "Adder.java", "Other.java", "Private.java"].map((path, i) => ({
      path, content: "original " + i, readOnly: !i, openByDefault: !i, hidden: i === 3,
    }));
    const project = { version: 1, files, sources: ["Main.java", "Adder.java", "Private.java"], fileTree: "OPEN", includeLearnerSources: false };
    const task = { ...source, sourceProject: project };
    const code = encodeFileBundle(files.slice(0, 3).map(file => ({ ...file, content: "learner" })));
    const run = runSnapshotFor(task, "input", code, "", java, true)!;
    const check = sampleSnapshotFor(task, sample, code, "", java)!;
    expect(run).toMatchObject({ endOfInput: true, testCase: { input: "input" } });
    if (!("policy" in run && "policy" in check)) throw Error("Missing policy");
    const input = compileInputFor("JAVA", code, run.policy, "C prelude");
    expect(input).toEqual(compileInputFor("JAVA", code, check.policy));
    expect(input).toMatchObject({ ok: true, hiddenPaths: ["Private.java"], request: {
      files: [{ content: "original 0" }, { content: "learner" }, { content: "learner" }, { content: "original 3" }],
      sources: project.sources,
    } });
  });
});
