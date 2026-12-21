import { javaAuthoringAllowed } from "@cove/shared";
import { AppException } from "../common/app-exception.js";
import { requireArduinoAuthoring } from "./arduino-authoring.js";

/** Gates writes only. A paused pilot must retain access to saved coursework. */
export function requireLanguageAuthoring(academyId: string, language: string | undefined) {
  requireArduinoAuthoring(academyId, language);
  if (language === "JAVA" && !javaAuthoringAllowed(academyId, process.env.JAVA_AUTHORING_ACADEMIES, process.env.NODE_ENV, process.env.JAVA_ALL_ACADEMIES_ENABLED))
    throw new AppException("PERMISSION_DENIED", 403, "Java authoring is disabled for this academy.");
}
