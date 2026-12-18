import { describe, expect, it } from "vitest";

import { parseGccDiagnostics } from "./gcc-diagnostics.js";

describe("parseGccDiagnostics", () => {
  it("returns located errors, warnings and notes in order", () => {
    const text = [
      "main.c: In function ‘main’:",
      "main.c:3:12: error: ‘x’ undeclared (first use in this function)",
      "    3 |     return x;",
      "      |            ^",
      "main.c:3:12: note: each undeclared identifier is reported only once",
      "main.cpp:7:5: warning: unused variable ‘y’ [-Wunused-variable]",
      "main.c:1:10: fatal error: missing.h: No such file or directory",
    ].join("\n");
    expect(parseGccDiagnostics(text)).toEqual([
      { file: "main.c", line: 3, column: 12, severity: "error", message: "‘x’ undeclared (first use in this function)" },
      { file: "main.c", line: 3, column: 12, severity: "note", message: "each undeclared identifier is reported only once" },
      { file: "main.cpp", line: 7, column: 5, severity: "warning", message: "unused variable ‘y’ [-Wunused-variable]" },
      { file: "main.c", line: 1, column: 10, severity: "error", message: "missing.h: No such file or directory" },
    ]);
  });

  it("names the project file each message is about", () => {
    const text = [
      "In file included from main.cpp:2:",
      "lib/sum.h:4:1: error: expected ‘;’ before ‘}’ token",
      "sum.c:6:1: error: expected ‘;’ before ‘}’ token",
      "./util.cc:2:3: warning: unused",
    ].join("\n");
    expect(parseGccDiagnostics(text).map(({ file, line }) => `${file}:${line}`)).toEqual([
      "lib/sum.h:4",
      "sum.c:6",
      "util.cc:2",
    ]);
  });

  it("ignores linker and unlocated messages", () => {
    const text = [
      "/usr/bin/ld: /usr/lib/gcc/aarch64-linux-gnu/12/../../../aarch64-linux-gnu/Scrt1.o: in function `_start':",
      "(.text+0x1c): undefined reference to `main'",
      "collect2: error: ld returned 1 exit status",
    ].join("\n");
    expect(parseGccDiagnostics(text)).toEqual([]);
  });
});

it("maps Java compiler locations to the correct source tab", () => {
  expect(parseGccDiagnostics("Calculator.java:6:9: error: cannot find symbol")).toEqual([
    { file: "Calculator.java", line: 6, column: 9, severity: "error", message: "cannot find symbol" },
  ]);
});
