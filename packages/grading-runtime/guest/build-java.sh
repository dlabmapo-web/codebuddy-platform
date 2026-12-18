#!/bin/sh
# The guest base uses a fixed Debian snapshot. Both JVMs are independent
# of the GCC trees and contain only the selected modules and runtime libs.
set -eu
cd /opt/cove
mkdir java
for role in compile run; do
  root=java/$role
  cp -a gcc-run-root "$root"
  cp -L "/lib/$(gcc -dumpmachine)/libz.so.1" "$root/lib/$(gcc -dumpmachine)/"
  modules=java.se,jdk.unsupported,jdk.charsets,jdk.localedata
  if [ "$role" = compile ]; then
    modules="$modules,jdk.compiler,jdk.zipfs"
    mkdir "$root/src" "$root/out"
    javac -d "$root/opt/cove" Compile.java
  fi
  jlink --add-modules "$modules" --no-header-files --no-man-pages --strip-debug --output "$root/jdk"
  if [ "$role" = compile ]; then
    cp "$(dirname "$(readlink -f /usr/bin/java)")/../lib/ct.sym" "$root/jdk/lib/"
  fi
  # jlink omits the default class archive. Build it from this role's JDK
  # before sealing its digest. Only platform classes are shared across JVMs.
  "$root/jdk/bin/java" -XX:ActiveProcessorCount=1 -XX:+UseSerialGC -Xshare:dump
  "$root/jdk/bin/java" -XX:ActiveProcessorCount=1 -XX:+UseSerialGC -Xshare:on -version
  gcc -DJAVA_GATE -static -O2 -Wall -Wextra -Werror -o "$root/opt/cove/exec-gate" exec-gate.c
  python3 tree_digest.py "$root" > "java/$role.digest"
done
# Permit the gate fork and glibc pthread creation. The child filter
# removes fork. Denied JVM feature probes receive EPERM.
# FileDispatcherImpl uses a private Unix socket pair. No socket/connect.
# pthread_getattr_np reads the affinity of individual JVM threads.
for arch in amd64 arm64; do
  sed -e '/^\/\//d' -e 's/flags == 17/flags == 17 || flags == 0x3d0f00/' \
      -e 's/memfd_create/socketpair(domain) { domain == 1 }, memfd_create/' \
      -e 's/sched_getaffinity(pid) { pid == 0 }/sched_getaffinity/' -e 's/option == 38/option == 38 || option == 15/' \
      -e 's/DEFAULT KILL/DEFAULT ERRNO(1)/' "gcc-run.$arch.policy" > "java.$arch.policy"
done
./check-policy java.amd64.policy java.arm64.policy
cp "java.$1.policy" java/java.policy
java -version 2>java/version
python3 tree_digest.py java > java.digest
