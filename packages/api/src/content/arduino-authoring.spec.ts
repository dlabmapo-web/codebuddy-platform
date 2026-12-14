import { afterEach, describe, expect, it, vi } from "vitest";
import { requireArduinoAuthoring } from "./arduino-authoring.js";

describe("Arduino authoring rollout", () => {
  const campus = "10000000-0000-4000-8000-000000000001";
  const other = "10000000-0000-4000-8000-000000000002";
  afterEach(() => vi.unstubAllEnvs());

  it("defaults to off without affecting existing courses", () => {
    vi.stubEnv("ARDUINO_AUTHORING_ACADEMIES", undefined);
    expect(() => requireArduinoAuthoring(campus, "ARDUINO")).toThrow();
    for (const language of ["PYTHON", "C_CPP", "WEB", undefined]) {
      expect(() => requireArduinoAuthoring(campus, language)).not.toThrow();
    }
  });

  it("requires the exact academy in production even when the wildcard is present", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("ARDUINO_AUTHORING_ACADEMIES", `*, ${campus} , `);
    expect(() => requireArduinoAuthoring(campus, "ARDUINO")).not.toThrow();
    expect(() => requireArduinoAuthoring(other, "ARDUINO")).toThrow();
  });

  it("allows a local wildcard", () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("ARDUINO_AUTHORING_ACADEMIES", "*");
    expect(() => requireArduinoAuthoring(other, "ARDUINO")).not.toThrow();
  });
});
