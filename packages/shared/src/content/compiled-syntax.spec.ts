import { describe, expect, it } from "vitest";
import { compiledSyntaxIssue } from "./compiled-syntax.js";

describe("compiled syntax lessons", () => {
  // Local OpenJDK 17.0.17 (Compile.java) and GCC/G++ 12.2 with LC_ALL=C.
  it.each([
    ["JAVA", "Main.java:3:14: error: ';' expected", "semicolon"],
    ["JAVA", "Main.java:3:9: error: ')' expected", "parenthesis"],
    ["JAVA", "Main.java:3:12: error: unclosed string literal", "string"],
    ["JAVA", "Main.java:5:2: error: reached end of file while parsing", "unfinished"],
    ["C", "main.c:3:1: error: expected ',' or ';' before 'return'", "semicolon"],
    ["C", "main.c:2:6: error: expected ')' before '{' token", "parenthesis"],
    ["C", 'main.c:2:12: warning: missing terminating " character\r\nmain.c:2:12: error: missing terminating " character', "string"],
    ["C", "main.c:4:1: error: expected declaration or statement at end of input", "unfinished"],
    ["CPP", "main.cpp:4:2: error: expected '}' at end of input", "brace"],
    ["CPP", "main.cpp:3:1: error: expected ‘;’ before ‘return’", "semicolon"],
    ["CPP", "include/calc.hpp:2:10: error: expected ')' before 'return'", "parenthesis"],
  ] as const)("classifies %s %s", (language, text, expected) => {
    expect(compiledSyntaxIssue(language, text)?.category).toBe(expected);
  });

  it.each([
    "Main.java:0:3: error: ';' expected",
    "Main.java:3:2: warning: ';' expected",
    "Main.java:2:4: error: cannot find symbol\nMain.java:3:2: error: ';' expected",
    "Main.java:2:4: error: incompatible types",
    "Exception in thread main java.lang.NullPointerException",
    "ld: undefined reference to main",
    "error: ';' expected",
    "",
  ])("does not guess from %s", text => {
    expect(compiledSyntaxIssue("JAVA", text)).toBeNull();
  });
});

it("explains the first Java error before cascading name and class errors", () => {
  const output = [
    "Main.java:17:9: error: illegal start of type",
    "Main.java:17:14: error: <identifier> expected",
    "Main.java:17:20: error: <identifier> expected",
    "Main.java:21:27: error: <identifier> expected",
    "Main.java:21:29: error: <identifier> expected",
    "Main.java:23:1: error: class, interface, or enum expected",
  ];
  expect(compiledSyntaxIssue("JAVA", output.join("\n"))).toMatchObject({
    category: "statementPlacement", file: "Main.java", line: 17, column: 9,
  });
  expect(compiledSyntaxIssue("JAVA", output[1]!)?.category).toBe("identifier");
  expect(compiledSyntaxIssue("JAVA", output[5]!)?.category).toBe("classBoundary");
});
