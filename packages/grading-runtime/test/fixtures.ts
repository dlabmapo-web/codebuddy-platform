import type { NativeGccDescriptor, NativeJavaDescriptor, NativeReleaseManifest } from "@cove/shared";
import { GCC_COMPILE_ARGV, JAVA_COMPILER, JAVA_RUNNER, NSJAIL_REVISION } from "../src/policy.js";
const digest = `sha256:${"1".repeat(64)}`;
export const manifest: NativeReleaseManifest = {
  schemaVersion: 1,
  descriptor: {
    schemaVersion: 1,
    engine: "native-cpython",
    pythonVersion: "3.12.12",
    architecture: "arm64",
    rootfsDigest: digest,
    packageManifestDigest: digest,
    nsjailRevision: NSJAIL_REVISION,
    nsjailBinaryDigest: digest,
    sandboxPolicyVersion: "nsjail-cpython-v1",
    sandboxPolicyDigest: digest,
    guestBootstrapDigest: digest,
    comparator: {
      engine: "pyodide",
      version: "0.28.3",
      packageDigest: digest,
      semanticsVersion: "stdio-v1",
    },
  },
  resources: {
    physicalMemoryMb: 4096,
    envelopeMemoryMb: 2048,
    serviceOverheadMb: 256,
    caseOverheadMb: 128,
    cpuSlots: 2,
    officialReservedSlots: 1,
    officialReservedMemoryMb: 768,
    maxCaseMemoryMb: 512,
    maxCasePids: 8,
    scratchMb: 16,
    maxCompilePids: 16,
    artifactStoreMb: 192,
  },
  eligibility: [],
};
export const gcc: NativeGccDescriptor = {
  schemaVersion: 1, engine: "native-gcc", gccVersion: "12.2.0", architecture: manifest.descriptor.architecture,
  toolchainRootfsDigest: digest, runRootfsDigest: digest, packageManifestDigest: digest,
  compile: { C: { argv: [...GCC_COMPILE_ARGV.C] }, CPP: { argv: [...GCC_COMPILE_ARGV.CPP], pchDigest: digest } },
  nsjailRevision: manifest.descriptor.nsjailRevision, nsjailBinaryDigest: manifest.descriptor.nsjailBinaryDigest,
  sandboxPolicyVersion: "nsjail-gcc-v1", compilePolicyDigest: digest, runPolicyDigest: digest, execGateDigest: digest,
  comparator: manifest.descriptor.comparator,
};
export const java: NativeJavaDescriptor = {
  schemaVersion: 1, engine: "native-java", javaVersion: "17.0.17", release: 8,
  architecture: gcc.architecture, treeDigest: digest, nsjailRevision: gcc.nsjailRevision,
  nsjailBinaryDigest: digest, sandboxPolicyVersion: "nsjail-java-v1", comparator: gcc.comparator,
  compiler: [...JAVA_COMPILER], runner: [...JAVA_RUNNER], heapDivisor: 2, maxPids: 32,
};
export const request = {
  code: "print(1)",
  stdin: "",
  timeLimitMs: 1000,
  memoryLimitMb: 128,
};
export const result = {
  stdout: "1\n",
  stderr: "",
  outcome: "PASSED" as const,
  runtimeMs: 1,
};
