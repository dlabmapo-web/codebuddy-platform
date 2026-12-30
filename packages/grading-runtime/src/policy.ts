import { type NativeNodeResources } from "@cove/shared";
export const NSJAIL_REVISION = "d8415bc8eea43cdd413daba25af63127019a1189";
/**
 * Longest case a prewarmed jail serves. A standby's supervisor backstop must
 * outlast its wait plus any case it may be given, so this bounds how long
 * learner code can outlive a crashed launcher. Longer cases start their own
 * jail, whose backstop is sized for that case alone.
 */
export const POOL_CASE_TIME_LIMIT_MS = 10_000;
export type JailPaths = {
  rootfs: string;
  policy: string;
  cgroup: string;
  log: string;
};
/**
 * The kernel CPU-time backstop for one case: whole seconds above the authored
 * limit, which the launcher's own cgroup sampling enforces first. The guest
 * bootstrap lowers its rlimit to this before GO; the launcher verifies it.
 */
export const cpuRlimitSeconds = (timeLimitMs: number) =>
  Math.ceil(timeLimitMs / 1000) + 1;
/**
 * Protobuf-text strings are escaped by JSON, never interpolated as shell syntax.
 *
 * Nothing here comes from a request: a jail is started for the node's largest
 * memory class and any case up to `caseTimeLimitMs`, so a verified standby can
 * serve any exercise within it. A case's own memory and CPU limits are applied,
 * and read back from the kernel, when it claims a jail and before its source runs.
 * `startupTimeoutMs` includes any time the jail may wait as a standby.
 */
export function jailConfig(
  paths: JailPaths,
  resources: NativeNodeResources,
  caseTimeLimitMs: number,
  startupTimeoutMs = 10000,
  cleanupTimeoutMs = 5000,
): string {
  const q = JSON.stringify;
  return `name: "cove-native-v1"
mode: ONCE
hostname: "learner"
cwd: "/tmp"
log_level: WARNING
log_file: ${q(paths.log)}
keep_env: false
envar: "LANG=C.UTF-8"
envar: "LC_ALL=C.UTF-8"
envar: "HOME=/tmp"
envar: "PATH=/usr/local/bin"
keep_caps: false
disable_no_new_privs: false
clone_newuser: true
clone_newns: true
clone_newpid: true
clone_newipc: true
clone_newnet: true
clone_newuts: true
clone_newcgroup: true
iface_no_lo: true
uidmap { inside_id: "65534" outside_id: "65534" count: 1 }
gidmap { inside_id: "65534" outside_id: "65534" count: 1 }
mount_proc: false
mount { src: ${q(paths.rootfs)} dst: "/" is_dir: true is_bind: true rw: false nosuid: true nodev: true }
mount { dst: "/tmp" is_dir: true fstype: "tmpfs" options: "size=${resources.scratchMb * 1024 * 1024},mode=1777" rw: true nosuid: true nodev: true noexec: true }
seccomp_policy_file: ${q(paths.policy)}
pass_fd: 3
use_cgroupv2: true
cgroupv2_mount: ${q(paths.cgroup)}
cgroup_mem_max: ${resources.maxCaseMemoryMb * 1024 * 1024}
cgroup_mem_swap_max: 0
cgroup_pids_max: ${resources.maxCasePids}
cgroup_cpu_ms_per_sec: 1000
rlimit_as_type: INF
rlimit_cpu: ${cpuRlimitSeconds(caseTimeLimitMs)}
rlimit_core: 0
rlimit_fsize: ${resources.scratchMb}
rlimit_nofile: 32
rlimit_nproc_type: HARD
rlimit_stack: 8
rlimit_stack_type: VALUE
time_limit: ${Math.ceil((startupTimeoutMs + caseTimeLimitMs + cleanupTimeoutMs) / 1000)}
exec_bin { path: "/usr/local/bin/python3.12" arg: "-I" arg: "-B" arg: "-u" arg: "/opt/cove/bootstrap.py" }
`;
}
/**
 * native-gcc compiler argv, run in `/src` so messages read `main.c:LINE:COL`.
 * C is compiled as Elice compiles it (GCC's default gnu11, no optimization);
 * C++ as judges do. The manifest's descriptor must carry exactly these, and a
 * C++ compile's options must match the precompiled header's.
 */
export const GCC_COMPILE_ARGV = Object.freeze({
  C: Object.freeze([
    "/usr/bin/gcc-12", "main.c", "-o", "/out/main", "-std=gnu11", "-Wall",
    "-DONLINE_JUDGE", "-lm", "-fdiagnostics-color=never", "-fmax-errors=20",
  ]),
  CPP: Object.freeze([
    "/usr/bin/g++-12", "main.cpp", "-o", "/out/main", "-O2", "-Wall",
    "-std=gnu++17", "-DONLINE_JUDGE", "-I/opt/cove/pch", "-Winvalid-pch",
    "-fdiagnostics-color=never", "-fmax-errors=20",
  ]),
});
export const JAVA_PIDS = 32;
const jvmArgs = Object.freeze([
  "/jdk/bin/java", "-XX:ActiveProcessorCount=1", "-XX:+UseSerialGC",
  "-XX:TieredStopAtLevel=1", "-XX:-UsePerfData", "-XX:-UseContainerSupport",
  "-Dfile.encoding=UTF-8", "-Duser.home=/tmp", "-Xms8m",
]);
export const JAVA_COMPILER = Object.freeze([...jvmArgs, "-Xmx192m", "-cp", "/opt/cove", "Compile"]);
export const JAVA_RUNNER = Object.freeze([...jvmArgs, "-Xmx{heap}m", "-cp", "/box/main", "Main"]);
export const JAVA_HEAP_DIVISOR = 2;
export const javaRunArgs = (memoryMb: number) =>
  JAVA_RUNNER.map(arg => arg.replace("{heap}", String(Math.floor(memoryMb / JAVA_HEAP_DIVISOR))));
export const GCC_SOURCE_NAME = Object.freeze({ JAVA: "Main.java", C: "main.c", CPP: "main.cpp" });
/**
 * The compiler argv for a compile: the descriptor's own argv for a single
 * file, or the same argv with `main.c` / `main.cpp` replaced by a project's
 * sources, in order. Everything else — compiler, standard, flags, output — is
 * the descriptor's, so a multi-file program is built exactly as a single file
 * is and the runtime identity does not change. Every source path has passed
 * `compileRequestSchema`, so none can be read as an option.
 */
export function gccCompileArgvFor(language: "C" | "CPP", sources?: readonly string[]): readonly string[] {
  const argv = GCC_COMPILE_ARGV[language];
  if (!sources) return argv;
  const at = argv.indexOf(GCC_SOURCE_NAME[language]);
  return [...argv.slice(0, at), ...sources, ...argv.slice(at + 1)];
}
/** One compile: 10 s of CPU, a 20 s wall backstop, 64 MiB of scratch and binary. */
export const GCC_COMPILE_LIMITS = Object.freeze({
  cpuMs: 10_000,
  wallMs: 20_000,
  scratchMb: 64,
  binaryMb: 64,
  nofile: 64,
});
type GccJailPaths = { root: string; policy: string; cgroup: string; log: string };
const sharedJailOptions = (paths: GccJailPaths, java: boolean) => {
  const q = JSON.stringify;
  return `mode: ONCE
hostname: "learner"
log_level: WARNING
log_file: ${q(paths.log)}
keep_env: false
envar: "LANG=C.UTF-8"
envar: "LC_ALL=C.UTF-8"
envar: "HOME=/tmp"
envar: "PATH=/usr/bin"
envar: "TMPDIR=/tmp"
keep_caps: false
disable_no_new_privs: false
clone_newuser: true
clone_newns: true
clone_newpid: true
clone_newipc: true
clone_newnet: true
clone_newuts: true
clone_newcgroup: true
iface_no_lo: true
uidmap { inside_id: "65534" outside_id: "65534" count: 1 }
gidmap { inside_id: "65534" outside_id: "65534" count: 1 }
mount_proc: false
mount { src: ${q(paths.root)} dst: "/" is_dir: true is_bind: true rw: false nosuid: true nodev: true }
seccomp_policy_file: ${q(paths.policy)}
pass_fd: 3
use_cgroupv2: true
cgroupv2_mount: ${q(paths.cgroup)}
cgroup_mem_swap_max: 0
cgroup_cpu_ms_per_sec: 1000
rlimit_as_type: INF
rlimit_core: 0
rlimit_nproc_type: HARD
${java ? 'envar: "LD_LIBRARY_PATH=/jdk/lib:/jdk/lib/server"\n' : ""}`;
};
/**
 * The compile jail: the toolchain root read-only, the launcher's source as a
 * read-only `/src`, an empty writable `/out` for the binary, and `/tmp` for
 * GCC's temporaries. Every writable mount is noexec. The exec gate execs the
 * driver after GO; it starts its stages within `maxCompilePids`.
 */
export function compileJailConfig(
  paths: GccJailPaths & { source: string; output: string },
  resources: NativeNodeResources,
  language: "C" | "CPP" | "JAVA",
  startupTimeoutMs = 10000,
  cleanupTimeoutMs = 5000,
  sources?: readonly string[],
): string {
  const q = JSON.stringify;
  const l = GCC_COMPILE_LIMITS;
  const java = language === "JAVA";
  const args = java ? [...JAVA_COMPILER, ...(sources ?? ["Main.java"])] : gccCompileArgvFor(language, sources);
  return `name: "cove-native-${java ? "java" : "gcc"}-compile-v1"
cwd: "/src"
${sharedJailOptions(paths, java)}mount { src: ${q(paths.source)} dst: "/src" is_dir: true is_bind: true rw: false nosuid: true nodev: true noexec: true }
mount { src: ${q(paths.output)} dst: "/out" is_dir: true is_bind: true rw: true nosuid: true nodev: true noexec: true }
mount { dst: "/tmp" is_dir: true fstype: "tmpfs" options: "size=${l.scratchMb * 1024 * 1024},mode=1777" rw: true nosuid: true nodev: true noexec: true }
cgroup_mem_max: ${resources.maxCaseMemoryMb * 1024 * 1024}
cgroup_pids_max: ${java ? JAVA_PIDS : resources.maxCompilePids}
rlimit_cpu: ${cpuRlimitSeconds(l.cpuMs)}
rlimit_fsize: ${l.binaryMb}
rlimit_nofile: ${l.nofile}
rlimit_stack: 8
rlimit_stack_type: VALUE
time_limit: ${Math.ceil((startupTimeoutMs + l.wallMs + cleanupTimeoutMs) / 1000)}
exec_bin { path: "/opt/cove/exec-gate" arg: "exec" ${args.map((arg) => `arg: ${q(arg)}`).join(" ")} }
`;
}
/**
 * The run jail of a compiled program: the run root read-only,
 * the leased artifact bound read-only and executable at `/box/main`, `/tmp`
 * noexec. The exec gate forks the program and reports how it ended, or in a
 * session forks it once for each test. The stack may use the whole memory limit,
 * so deep recursion behaves as on judges.
 */
export function binaryJailConfig(
  paths: GccJailPaths & { artifact: string },
  resources: NativeNodeResources,
  memoryLimitMb: number,
  caseTimeLimitMs: number,
  startupTimeoutMs = 10000,
  cleanupTimeoutMs = 5000,
  java = false,
  gate: "run" | "session" = "run",
): string {
  const q = JSON.stringify;
  const args = java ? javaRunArgs(memoryLimitMb) : ["/box/main"];
  return `name: "cove-native-${java ? "java" : "gcc"}-run-v1"
cwd: "/tmp"
${sharedJailOptions(paths, java)}mount { src: ${q(paths.artifact)} dst: "/box/main" is_dir: false is_bind: true rw: false nosuid: true nodev: true${java ? " noexec: true" : ""} }
mount { dst: "/tmp" is_dir: true fstype: "tmpfs" options: "size=${resources.scratchMb * 1024 * 1024},mode=1777" rw: true nosuid: true nodev: true noexec: true }
cgroup_mem_max: ${resources.maxCaseMemoryMb * 1024 * 1024}
cgroup_pids_max: ${java ? JAVA_PIDS : resources.maxCasePids}
rlimit_cpu: ${cpuRlimitSeconds(caseTimeLimitMs)}
rlimit_fsize: ${resources.scratchMb}
rlimit_nofile: 32
rlimit_stack: ${memoryLimitMb}
rlimit_stack_type: VALUE
time_limit: ${Math.ceil((startupTimeoutMs + caseTimeLimitMs + cleanupTimeoutMs) / 1000)}
exec_bin { path: "/opt/cove/exec-gate" arg: ${q(gate)} ${args.map((arg) => `arg: ${q(arg)}`).join(" ")} }
`;
}
