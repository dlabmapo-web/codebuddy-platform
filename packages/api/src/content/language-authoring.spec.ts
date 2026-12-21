import { afterEach, expect, it, vi } from "vitest";
import { requireLanguageAuthoring } from "./language-authoring.js";

afterEach(() => vi.unstubAllEnvs());

it("limits production Java writes to named pilot academies and supports pausing", () => {
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("JAVA_AUTHORING_ACADEMIES", undefined);
  expect(() => requireLanguageAuthoring("a", "JAVA")).toThrow();
  vi.stubEnv("JAVA_AUTHORING_ACADEMIES", "*, a, b");
  expect(() => requireLanguageAuthoring("a", "JAVA")).not.toThrow();
  expect(() => requireLanguageAuthoring("c", "JAVA")).toThrow();
  vi.stubEnv("JAVA_AUTHORING_ACADEMIES", "");
  expect(() => requireLanguageAuthoring("a", "JAVA")).toThrow();
  for (const language of ["PYTHON", "C_CPP", "WEB"]) requireLanguageAuthoring("a", language);
});

it("enables Java across academies and restores the pilot when disabled", () => {
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("JAVA_AUTHORING_ACADEMIES", "first");
  vi.stubEnv("JAVA_ALL_ACADEMIES_ENABLED", "true");
  for (const id of ["first", "second"]) expect(() => requireLanguageAuthoring(id, "JAVA")).not.toThrow();
  expect(() => requireLanguageAuthoring("", "JAVA")).toThrow();
  vi.stubEnv("JAVA_ALL_ACADEMIES_ENABLED", "false");
  expect(() => requireLanguageAuthoring("second", "JAVA")).toThrow();
});
