/*
 * What the trusted first process of a jail does around a program's own process.
 * The exec gate and the Python bootstrap's `_cove` module share it, so there is
 * one filter and one session protocol to review.
 *
 * A session runs the tests of ONE submission in one jail, each in a new child:
 *
 *   gate -> host  "S"   ready for tests; stdin has ended
 *   host -> gate  "T"   the gate forks a child
 *   child -> host "C"   the child holds its own pipes and the program filter
 *   host -> child "I"   the host opened those pipes, and writes the test's input
 *   child -> host "A"   the input is read and the CPU-time rlimit lowered
 *   host -> child "G"   the child closes FD 3 and runs the program
 *   gate -> host  "E"   the child has ended and is still a zombie
 *
 * A child inherits the gate's memory, so the gate must never hold anything of a
 * test: not its input or output, and not how it ended. Eight bits of an exit
 * code are enough to carry hidden input to a later test. The host reads the
 * ending from the kernel (/proc/PID/stat) before the next "T" reaps the child.
 */
#ifndef COVE_CONFINE_H
#define COVE_CONFINE_H
#include <errno.h>
#include <linux/audit.h>
#include <linux/filter.h>
#include <linux/seccomp.h>
#include <signal.h>
#include <stddef.h>
#include <sys/syscall.h>
#include <sys/types.h>
#include <sys/wait.h>
#include <unistd.h>

#define CONTROL 3

#if defined(__x86_64__)
#define GATE_AUDIT_ARCH AUDIT_ARCH_X86_64
#elif defined(__aarch64__)
#define GATE_AUDIT_ARCH AUDIT_ARCH_AARCH64
#else
#error "Unsupported architecture"
#endif

#define DENY(nr)                                       \
  BPF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, (nr), 0, 1),     \
  BPF_STMT(BPF_RET | BPF_K, SECCOMP_RET_KILL_PROCESS)

/*
 * The second filter, on the program's process only. The jail's policy lets the
 * gate make one child and wait for it; none of that is the program's to use.
 * Only the Java build permits pthread creation. Needs no-new-privileges, which
 * NsJail sets: without it the kernel refuses the filter and nothing runs.
 */
static inline void program_filter(void) {
  struct sock_filter filter[] = {
    BPF_STMT(BPF_LD | BPF_W | BPF_ABS, offsetof(struct seccomp_data, arch)),
    BPF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, GATE_AUDIT_ARCH, 1, 0),
    BPF_STMT(BPF_RET | BPF_K, SECCOMP_RET_KILL_PROCESS),
    BPF_STMT(BPF_LD | BPF_W | BPF_ABS, offsetof(struct seccomp_data, nr)),
#if defined(__x86_64__)
    /* x32 numbers carry this bit; none is ever the program's to use. */
    BPF_JUMP(BPF_JMP | BPF_JGE | BPF_K, 0x40000000, 0, 1),
    BPF_STMT(BPF_RET | BPF_K, SECCOMP_RET_KILL_PROCESS),
    DENY(__NR_fork),
    DENY(__NR_vfork),
#endif
#ifdef JAVA_GATE
    /* Only the JVM's pthread_create flags, never a fork or new namespace. */
    BPF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, __NR_clone, 0, 4),
    BPF_STMT(BPF_LD | BPF_W | BPF_ABS, offsetof(struct seccomp_data, args[0])),
    BPF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, 0x3d0f00, 1, 0),
    BPF_STMT(BPF_RET | BPF_K, SECCOMP_RET_KILL_PROCESS),
    BPF_STMT(BPF_RET | BPF_K, SECCOMP_RET_ALLOW),
    BPF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, __NR_clone3, 0, 1),
    BPF_STMT(BPF_RET | BPF_K, SECCOMP_RET_ERRNO | ENOSYS),
#else
    DENY(__NR_clone),
    DENY(__NR_clone3),
#endif
    DENY(__NR_memfd_create),
    DENY(__NR_seccomp),
#ifndef JAVA_GATE
    DENY(__NR_prctl),
    DENY(__NR_waitid),
#endif
    BPF_STMT(BPF_RET | BPF_K, SECCOMP_RET_ALLOW),
  };
  struct sock_fprog program = {
    .len = (unsigned short)(sizeof filter / sizeof filter[0]),
    .filter = filter,
  };
  if (syscall(SYS_seccomp, SECCOMP_SET_MODE_FILTER, 0, &program) != 0) _exit(126);
}

#ifndef JAVA_GATE
/*
 * Gives the calling child pipes of its own as stdin, stdout and stderr, and
 * closes everything else but CONTROL. Nothing it could change or fill is shared
 * with another test. The host opens the other ends through /proc.
 */
static inline void own_pipes(void) {
  int input[2], output[2], errors[2];
  if (pipe2(input, 0) != 0 || pipe2(output, 0) != 0 || pipe2(errors, 0) != 0) _exit(126);
  if (dup2(input[0], 0) != 0 || dup2(output[1], 1) != 1 || dup2(errors[1], 2) != 2) _exit(126);
  if (syscall(SYS_close_range, CONTROL + 1, ~0U, 0) != 0) _exit(126);
}

/* Waits for the child without learning how it ended. `WNOWAIT` leaves it a zombie. */
static inline int child_ended(pid_t child, int options) {
  for (;;) {
    if (waitid(P_PID, (id_t)child, NULL, WEXITED | options) == 0) return 0;
    if (errno != EINTR) return -1;
  }
}
#endif
#endif
