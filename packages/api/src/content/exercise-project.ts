import { createHash } from "node:crypto";
import { AppException } from "../common/app-exception.js";
import {
  composeArduinoProject,
  encodeFileBundle,
  exerciseProjectIssues,
  exerciseProjectSchema,
  learnerProjectFor,
  type ExerciseProject,
  type LearnerProject,
} from "@cove/shared";

/**
 * A stored `source_project`, read back.
 *
 * Written only through `exerciseProjectSchema`, so a row that no longer parses
 * is corruption: it is reported, and the exercise reads as single-file rather
 * than handing a learner something half-understood.
 */
export function storedExerciseProject(raw: unknown): ExerciseProject | null {
  if (raw === null || raw === undefined) return null;
  const parsed = exerciseProjectSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

/** What a learner's workspace may know: never a hidden path or any content. */
export function learnerProjectView(raw: unknown, language?: string): LearnerProject | null {
  if (language === "ARDUINO") {
    const project = requireSketch(raw);
    return { ...learnerProjectFor(project), fingerprint: digest(project) };
  }
  const project = storedExerciseProject(raw);
  return project ? learnerProjectFor(project) : null;
}

function digest(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

function requireSketch(raw: unknown): ExerciseProject {
  const project = storedExerciseProject(raw);
  if (!project || exerciseProjectIssues(project, "ARDUINO").length > 0)
    throw new AppException("EXERCISE_VALIDATION_FAILED", 409, "This Arduino project needs repair by its author.");
  return project;
}

/** Parse through the schema first so PostgreSQL JSONB property ordering cannot affect identity. */
export function arduinoFingerprint(raw: unknown): string {
  return digest(requireSketch(raw));
}

type SketchRequest = { code: string; projectFingerprint?: string };

/** Compare request bytes rather than recomposing from a possibly updated starter on a replay. */
export function receiptCodeMatches(input: SketchRequest, code: string, snapshot: unknown): boolean {
  const hash = (snapshot as { arduinoRequestHash?: string } | null)?.arduinoRequestHash;
  return hash ? hash === digest([input.projectFingerprint, input.code]) : code === input.code;
}

export function freezeArduinoSubmission(raw: unknown, input: SketchRequest) {
  const project = requireSketch(raw);
  const fingerprint = digest(project);
  if (input.projectFingerprint !== fingerprint)
    throw new AppException("CONTENT_EDIT_CONFLICT", 409);
  const result = composeArduinoProject(project, input.code);
  if (!result.ok || !result.files.some((file, i) => !project.files[i]!.readOnly && file.content.trim()))
    throw new AppException("EXERCISE_VALIDATION_FAILED", 400, "Submit a complete sketch with editable source.");
  return {
    code: encodeFileBundle(result.files),
    metadata: {
      arduinoProfile: project.arduinoProfile!,
      projectFingerprint: fingerprint,
      arduinoRequestHash: digest([fingerprint, input.code]),
    },
  };
}
