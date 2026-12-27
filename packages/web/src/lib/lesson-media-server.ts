import { randomUUID } from 'node:crypto';
import { cookies } from 'next/headers';
import { cache } from 'react';
import type { PdfReadResult, VideoReadResult } from '@cove/shared';
import { publicConfig } from './config';
import { getSessionAccessToken } from './orpc-server';

/** Seed the existing media query during the server render. */
type LessonMedia<T> = { data: T extends 'documents' ? PdfReadResult : VideoReadResult; token: string } | null;

export function readLessonMedia<T extends 'documents' | 'videos'>(kind: T, academyId: string, materialId: string, options: { classId?: string; preview?: boolean; exerciseMaterialId?: string } = {}): Promise<LessonMedia<T>> {
  return readOnce(kind, academyId, materialId, options.classId, options.preview, options.exerciseMaterialId) as Promise<LessonMedia<T>>;
}

/** Shared by the page and its tab title. `cache()` needs plain arguments. */
const readOnce = cache(async (kind: 'documents' | 'videos', academyId: string, materialId: string, classId?: string, preview?: boolean, exerciseMaterialId?: string) => {
  try {
    const accessToken = await getSessionAccessToken();
    if (!accessToken) return null;
    const base = (process.env.INTERNAL_API_RPC_URL?.trim() || publicConfig.apiUrl).replace(/\/rpc\/?$/, `/${kind}`);
    const role = (await cookies()).get('cove_view_role')?.value;
    const query = new URLSearchParams({ academyId, materialId });
    if (kind === 'documents' && exerciseMaterialId) query.set('exerciseMaterialId', exerciseMaterialId);
    if (classId) query.set('classId', classId);
    if (preview) query.set('preview', 'true');
    const response = await fetch(`${base}?${query}`, {
      cache: 'no-store', headers: { Authorization: `Bearer ${accessToken}`, ...(role ? { 'X-Cove-View-Role': role } : {}) },
    });
    return response.ok ? { data: await response.json(), token: randomUUID() } : null;
  } catch { return null; }
});
