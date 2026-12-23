import type { ManualWorkspace } from '@cove/shared';
import { randomUUID } from 'node:crypto';
import { cookies } from 'next/headers';
import { cache } from 'react';

import { publicConfig } from '@/lib/config';
import { getSessionAccessToken } from '@/lib/orpc-server';

/**
 * The manual workspace read the client would make after hydration, made during
 * the server render instead, so the page arrives with its activity and the
 * reads that depend on it start at once.
 *
 * The same endpoint, token and view-role header as `manualApi.read`. Any
 * failure returns null and the client reads exactly as before.
 */
export function readManualWorkspace({ academyId, materialId, preview, classId }: ManualTarget) {
  return readOnce(academyId, materialId, preview, classId);
}

type ManualTarget = {
  academyId: string;
  materialId: string;
  preview?: boolean;
  classId?: string;
};

/** Shared by the page and its tab title. `cache()` needs plain arguments. */
const readOnce = cache(async (
  academyId: string,
  materialId: string,
  preview?: boolean,
  classId?: string,
): Promise<{ workspace: ManualWorkspace; token: string } | null> => {
  const target = { academyId, materialId, preview, classId };
  try {
    const accessToken = await getSessionAccessToken();
    if (!accessToken) return null;
    const base = (process.env.INTERNAL_API_RPC_URL?.trim() || publicConfig.apiUrl).replace(/\/rpc\/?$/, '/manual');
    const query = new URLSearchParams(
      Object.entries(target)
        .filter(([, value]) => value !== undefined)
        .map(([key, value]) => [key, String(value)]),
    );
    const viewRole = (await cookies()).get('cove_view_role')?.value;
    const response = await fetch(`${base}?${query}`, {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        ...(viewRole ? { 'X-Cove-View-Role': viewRole } : {}),
      },
      cache: 'no-store',
    });
    if (!response.ok) return null;
    return { workspace: (await response.json()) as ManualWorkspace, token: randomUUID() };
  } catch {
    return null;
  }
});
