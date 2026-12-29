import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { bearerMatches, metricsToken } from "./metrics-token.js";

describe("metrics token", () => {
  const folder = mkdtempSync(join(tmpdir(), "cove-metrics-token-"));
  const path = join(folder, "graders");
  afterAll(() => rmSync(folder, { recursive: true, force: true }));

  it("appears after the grader has started, can be replaced, and wins over the environment", () => {
    const alone = metricsToken(undefined, path), both = metricsToken("e".repeat(32), path);
    expect([alone(), both()]).toEqual([undefined, "e".repeat(32)]);
    writeFileSync(path, "too short");
    expect(alone()).toBeUndefined();
    writeFileSync(path, `${"a".repeat(64)}\n`);
    expect([alone(), both()]).toEqual(["a".repeat(64), "a".repeat(64)]);
    writeFileSync(path, "b".repeat(64));
    expect(alone()).toBe("b".repeat(64));
  });

  it("accepts only the whole token", () => {
    const token = "a".repeat(32);
    expect(bearerMatches(`Bearer ${token}`, token)).toBe(true);
    for (const header of [undefined, "", token, `Bearer ${token}a`, `Bearer ${"b".repeat(32)}`]) expect(bearerMatches(header, token)).toBe(false);
  });
});
