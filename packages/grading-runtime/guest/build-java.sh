#!/bin/sh
# The guest base uses a fixed Debian snapshot. Both JVMs are independent
# of the GCC trees and contain only the selected modules and runtime libs.
set -eu
cd /opt/cove
mkdir java
training=$(mktemp -d)
trap 'rm -rf "$training"' EXIT
# Only this fixed build-time example is compiled or run for CDS training.
# Keep it outside both sealed roots and off the archive dump's classpath.
cat > "$training/Main.java" <<'JAVA'
public class Main {
    public static void main(String[] args) {
        java.util.Scanner input = new java.util.Scanner(System.in);
        System.out.println(input.nextInt() + 1);
    }
}
JAVA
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
    "$root/jdk/bin/javac" -J-Xshare:off -J-XX:DumpLoadedClassList="$training/compile.loaded" \
      --release 8 -proc:none -encoding UTF-8 -classpath "$training" -d "$training" "$training/Main.java"
  else
    echo 41 | "$root/jdk/bin/java" -Xshare:off -XX:DumpLoadedClassList="$training/run.loaded" \
      -cp "$training" Main > "$training/result"
    test "$(cat "$training/result")" = 42
  fi
  # Extend the JDK defaults with platform classes used by this role. Exclude
  # application classes, generated proxies and class-list metadata.
  grep -E '^(java|javax|jdk|sun|com/sun)/[A-Za-z0-9_$/]+$' "$training/$role.loaded" > "$training/extra"
  "$root/jdk/bin/java" -XX:ActiveProcessorCount=1 -XX:+UseSerialGC \
    -XX:ExtraSharedClassListFile="$training/extra" -Xshare:dump
  "$root/jdk/bin/java" -XX:ActiveProcessorCount=1 -XX:+UseSerialGC \
    -Xshare:on -XX:+PrintSharedArchiveAndExit > "$training/archive"
  if [ "$role" = compile ]; then
    grep -Fq 'com.sun.tools.javac.main.JavaCompiler' "$training/archive"
  else
    grep -Fq 'java.util.Scanner' "$training/archive"
  fi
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
