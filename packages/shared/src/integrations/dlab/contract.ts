import { z } from 'zod';

export const dlabExternalId = z.string().min(1).max(64);
const status = z.enum(['active', 'inactive']);
const timestamp = z.iso.datetime({ offset: true }).optional();
export const dlabCampusSchema = z.object({
  name: z.string().min(1).max(200),
  campus_type: z.enum(['direct', 'franchise']).optional(),
  status,
  updated_at: timestamp,
});
export const dlabUserSchema = z.object({
  external_campus_id: dlabExternalId,
  external_campus_ids: z.array(dlabExternalId).max(100).optional(),
  name: z.string().min(1).max(200),
  grade: z.string().max(100).optional(),
  user_role: z.string().min(1).max(64),
  account_status: status,
  updated_at: timestamp,
});
export const dlabInboundUserSchema = dlabUserSchema.extend({
  restore_request_id: z.uuid().optional(),
});
export const dlabSsoUserSchema = dlabUserSchema.omit({ updated_at: true }).extend({
  external_user_id: dlabExternalId,
  issued_at: timestamp,
});
export type DlabUser = z.infer<typeof dlabUserSchema>;
export type DlabInboundUser = z.infer<typeof dlabInboundUserSchema>;
export type DlabSsoUser = z.infer<typeof dlabSsoUserSchema>;

/** Restrict post-login destinations before and after checking academy ownership. */
export function safeDlabReturnTo(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 1024 || !value.startsWith('/academy/')) return null;
  if (/[\\\x00-\x20\x7f%?#]/.test(value) || value.includes('//') || value.split('/').some(p => p === '.' || p === '..')) return null;
  return /^\/academy\/[a-z0-9]+(?:-[a-z0-9]+)*(?:\/[a-zA-Z0-9_/-]*)?$/.test(value) ? value : null;
}

/** A 200 user response represents a committed real directory projection. */
export const dlabDirectoryUserResultSchema = z.object({
  ok: z.literal(true), id: z.uuid(), request_id: z.uuid().optional(),
  outcome: z.enum(['applied','unchanged','applied_restricted']),
  provisioning_status: z.literal('READY'), membership_ids: z.array(z.uuid()),
  restoration: z.discriminatedUnion('outcome', [
    z.object({ restore_request_id: z.uuid(), outcome: z.literal('already_processed') }),
    z.object({
      restore_request_id: z.uuid(), outcome: z.enum(['restored', 'already_active']),
      account_status: z.literal('ACTIVE'), membership_status: z.literal('ACTIVE'),
    }),
  ]).optional(),
});
export type DlabDirectoryUserResult = z.infer<typeof dlabDirectoryUserResultSchema>;
export const dlabDirectoryCampusResultSchema = z.discriminatedUnion('provisioning_status',[
  z.object({ ok:z.literal(true),id:z.uuid(),request_id:z.uuid(),outcome:z.enum(['applied','unchanged','applied_restricted']),provisioning_status:z.literal('READY') }),
  z.object({ ok:z.literal(true),request_id:z.uuid(),outcome:z.literal('source_only_inactive'),provisioning_status:z.literal('SOURCE_ONLY_INACTIVE') }),
]);
