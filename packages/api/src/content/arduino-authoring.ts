import { AppException } from "../common/app-exception.js";

/** Independent pilot control. Read paths stay available when a campus is disabled. */
export function requireArduinoAuthoring(academyId: string, language: string | undefined) {
  if (language !== "ARDUINO" || process.env.ARDUINO_AUTHORING_ALL_ACADEMIES === "true") return;
  const allowed = (process.env.ARDUINO_AUTHORING_ACADEMIES ?? "").split(",").map(id => id.trim());
  if (allowed.includes(academyId) || (process.env.NODE_ENV !== "production" && allowed.includes("*"))) return;
  throw new AppException("PERMISSION_DENIED", 403, "Arduino authoring is disabled for this academy.");
}
