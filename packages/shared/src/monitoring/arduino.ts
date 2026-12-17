import { z } from "zod";
import { watchIdentitySchema } from "./events.js";

// Always send a complete state. No transcript, compiler text, build IDs,
// paths, port identifiers or arbitrary strings cross this boundary.
const file = z.number().int().min(0).max(255);
const revision = z.number().int().nonnegative();
const board = z.enum(["uno", "mega"]);
export const arduinoStateSchema = z.strictObject({
  fingerprint: z.string().regex(/^[0-9a-f]{64}$/),
  file,
  revision,
  operation: revision,
  buildRevision: revision.nullable(),
  uploadRevision: revision.nullable(),
  phase: z.enum(["idle", "queued", "building", "succeeded", "failed", "timed_out", "canceled", "expired", "busy", "unavailable", "staleProject"]),
  targets: z.array(z.strictObject({
    board, ok: z.boolean(),
    location: z.strictObject({ file, line: z.number().int().positive().max(1000000), column: z.number().int().positive().max(1000000) }).optional(),
  })).max(2),
  connected: board.nullable(),
  notice: z.enum(["serialTimeout","verifyFailed","uploadUnavailable","unsupported","opening","wrongBoard","portError","uploadFailed",
    "verified","writing","verifying","expired","unavailable","busy","staleProject","stale"]).nullable(),
});
export type ArduinoState = z.infer<typeof arduinoStateSchema>;
export const arduinoRequestSchema = z.strictObject({ draftId: z.uuid(), requestId: z.uuid() });
export const arduinoResyncSchema = arduinoRequestSchema.extend({ identity: watchIdentitySchema.strict() });
export const arduinoStatusSchema = z.strictObject({
  draftId: z.uuid(), requestId: z.uuid().optional(), sequence: revision, state: arduinoStateSchema,
});
export const arduinoChangedSchema = arduinoStatusSchema.extend({
  source: z.uuid(), identity: watchIdentitySchema.strict(),
});
