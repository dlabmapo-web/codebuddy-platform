import { closeSync, constants, fstatSync, openSync, readFileSync, statSync } from "node:fs";
import { Socket } from "node:net";
import type { Readable } from "node:stream";
import { join } from "node:path";
import { NativeInfrastructureError } from "./contract.js";
import type { ByteCapture } from "./framing.js";
import { cpuRlimitSeconds } from "./policy.js";
import { readControl } from "./cgroups.js";
import type { Jail } from "./launcher.js";
/*
 * What the kernel says about a process inside a jail. Learner code can print
 * anything; nothing here is read from what it prints.
 */
/** A guest process without privileges, and how many seccomp filters it carries. */
export function guestFilters(status: string): number {
  if (
    !/^Uid:\s+65534\s+65534\s+65534\s+65534$/m.test(status) ||
    !/^Gid:\s+65534\s+65534\s+65534\s+65534$/m.test(status) ||
    !/^CapEff:\s+0+$/m.test(status) ||
    !/^CapPrm:\s+0+$/m.test(status) ||
    !/^CapInh:\s+0+$/m.test(status) ||
    !/^CapAmb:\s+0+$/m.test(status) ||
    !/^NoNewPrivs:\s+1$/m.test(status) ||
    !/^Seccomp:\s+2$/m.test(status)
  )
    throw new NativeInfrastructureError("Guest privilege/seccomp controls absent");
  return Number(/^Seccomp_filters:\s+(\d+)$/m.exec(status)?.[1] ?? 0);
}
/** The process carries the program filter on top of its jail's. */
export function verifyConfined(jail: Jail, status: string) {
  if (guestFilters(status) !== jail.filters! + 1)
    throw new NativeInfrastructureError("Program seccomp filter was not installed");
}
export const processStatus = (pid: string) => readFileSync(`/proc/${pid}/status`, "utf8");
/** The CPU-time rlimit that ends learner code when the launcher does not. */
export function verifyCpuLimit(pid: string, timeLimitMs: number) {
  const seconds = String(cpuRlimitSeconds(timeLimitMs));
  const limits = readFileSync(`/proc/${pid}/limits`, "utf8");
  const cpu = /^Max cpu time\s+(\S+)\s+(\S+)\s+seconds\s*$/m.exec(limits);
  if (!cpu || cpu[1] !== seconds || cpu[2] !== seconds)
    throw new NativeInfrastructureError("Jail CPU rlimit mismatch");
}
/** The jail's one child, held before it has any input: its own process, and confined. */
export async function testProcess(jail: Jail): Promise<string> {
  const pids = (await readControl(join(jail.inner!, "cgroup.procs"))).split(/\s+/);
  const [pid] = pids.filter((x) => x !== jail.pid);
  if (pids.length !== 2 || !pid || !/^\d+$/.test(pid))
    throw new NativeInfrastructureError("Expected one gated test process");
  const status = processStatus(pid);
  if (!new RegExp(`^PPid:\\s+${jail.pid}$`, "m").test(status))
    throw new NativeInfrastructureError("Test process has another parent");
  verifyConfined(jail, status);
  return pid;
}
/** A closed pipe may have lost bytes. Only EOF proves we read all of them. */
export function captureTestOutput(pipe: Readable, capture: ByteCapture): Promise<boolean> {
  pipe.on("data", (chunk: Buffer) => capture.append(chunk));
  return new Promise((resolve) => {
    pipe.once("error", () => resolve(false));
    pipe.once("close", () => resolve(pipe.readableEnded && !pipe.errored));
  });
}
/**
 * The host's ends of the pipes a test's process made for itself. They reach that
 * process alone: no other test, and not the jail's parent, ever holds them.
 */
export function openTestPipes(pid: string, stdout: ByteCapture, stderr: ByteCapture) {
  const opened: Socket[] = [];
  const open = (fd: 0 | 1 | 2) => {
    const handle = openSync(`/proc/${pid}/fd/${fd}`, (fd === 0 ? constants.O_WRONLY : constants.O_RDONLY) | constants.O_NONBLOCK);
    if (!fstatSync(handle).isFIFO()) {
      closeSync(handle);
      throw new NativeInfrastructureError("Test process has no pipes of its own");
    }
    const socket = new Socket({ fd: handle, readable: fd !== 0, writable: fd === 0 });
    // Input delivery is checked by the guest's acknowledgement.
    if (fd === 0) socket.on("error", () => {});
    opened.push(socket);
    return socket;
  };
  const close = () => opened.forEach((socket) => socket.destroy());
  try {
    const input = open(0);
    const drained = Promise.all([
      captureTestOutput(open(1), stdout),
      captureTestOutput(open(2), stderr),
    ]).then(([out, err]) => out && err);
    return { input, drained, close };
  } catch (error) {
    close();
    throw error;
  }
}
/**
 * How an ended process ended, while its parent has not reaped it: the wait
 * status in field 52 of `/proc/PID/stat`. The name in field 2 may hold anything.
 */
export function endingOf(stat: string): { exit: number } | { signal: number } {
  const fields = stat.slice(stat.lastIndexOf(")") + 2).trim().split(" ");
  const status = Number(fields[49]);
  if (fields[0] !== "Z" || fields.length < 50 || !Number.isInteger(status))
    throw new NativeInfrastructureError("The kernel reports no ending");
  return status & 0x7f ? { signal: status & 0x7f } : { exit: (status >> 8) & 0xff };
}
export const testEnding = (pid: string) => endingOf(readFileSync(`/proc/${pid}/stat`, "utf8"));
/** Memory the kernel may still account to the jail after a test, in its own batches. */
const MEMORY_SLACK_BYTES = 1024 * 1024;
export type JailState = { scratch: string; heldBytes: number };
const counter = (raw: string) => {
  const value = Number(raw);
  if (!/^\d+$/.test(raw) || !Number.isSafeInteger(value))
    throw new NativeInfrastructureError("Invalid jail memory accounting");
  return value;
};
/** Subtract clean file cache at EACH boundary. Shared memory is charged to
 * file too, but remains part of the test's footprint. Never credit a missing
 * or inconsistent reading, even if total usage appears to have fallen. */
export function heldBytes(current: string, stat: string): number {
  const field = (name: string) => {
    const lines = stat.split("\n").filter(line => line.startsWith(name + " "));
    return counter(lines.length === 1 ? lines[0]!.slice(name.length + 1) : "");
  };
  const total = counter(current), file = field("file"), shared = field("shmem");
  if (!total || file < shared || file > total)
    throw new NativeInfrastructureError("Inconsistent jail memory accounting");
  return total - (file - shared);
}
export function withinMemorySlack(before: number, after: number): boolean {
  return after - before <= MEMORY_SLACK_BYTES;
}
/** Close to the limit, copy-on-write and the resident parent can change a
 * verdict. Only the original single-test path decides those cases. A peak
 * from an earlier test can only cause a conservative retirement. */
export function nearMemoryLimit(peak: string, limitMb: number): boolean {
  const bytes = counter(peak);
  return bytes === 0 || bytes >= (limitMb - 4) * 1024 * 1024;
}
/**
 * What the next test could find. For scratch that is more than its files: the
 * directory's times and the numbers of new files would tell of files long gone.
 */
export async function jailState(jail: Jail): Promise<JailState> {
  const s = statSync(`/proc/${jail.pid}/root/tmp`, { bigint: true });
  return {
    scratch: [s.dev, s.ino, s.mode, s.uid, s.gid, s.nlink, s.size, s.mtimeNs, s.ctimeNs, s.atimeNs].join(),
    heldBytes: heldBytes(
      await readControl(join(jail.inner!, "memory.current")),
      await readControl(join(jail.inner!, "memory.stat")),
    ),
  };
}
/** Nothing of the last test is left: no process, no trace in scratch, no memory. */
export async function leftAsFound(jail: Jail, before: JailState): Promise<boolean> {
  if (jail.exited || jail.earlyOutput) return false;
  if ((await readControl(join(jail.inner!, "cgroup.procs"))) !== jail.pid) return false;
  const after = await jailState(jail);
  if (after.scratch !== before.scratch) return false;
  return withinMemorySlack(before.heldBytes, after.heldBytes);
}
