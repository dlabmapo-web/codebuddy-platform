import { useEffect, useId, useMemo } from 'react';
import { queryOptions, useQuery, useQueryClient } from '@tanstack/react-query';
import { pdfSignedUrlSeconds, type PdfReadResult } from '@cove/shared';
import { pdfApi } from '@/lib/pdf-api';

/**
 * How long a signed link is reused. It stops two minutes before the link
 * expires, which leaves time to download the file it opens.
 */
export const PDF_LINK_FRESH_MS = (pdfSignedUrlSeconds - 120) * 1_000;

export type InitialReference = Promise<{ data: PdfReadResult; token: string } | null>;
export type PdfTarget = { academyId: string; materialId: string; preview?: boolean; exerciseMaterialId?: string };

export function pdfQuery({ academyId, materialId, preview = false, exerciseMaterialId }: PdfTarget) {
  return queryOptions({
    queryKey: ['pdf', academyId, materialId, preview, ...(exerciseMaterialId ? [exerciseMaterialId] : [])],
    queryFn: () => pdfApi.read({ academyId, materialId, preview, exerciseMaterialId }),
    retry: false,
    staleTime: PDF_LINK_FRESH_MS,
  });
}

export const pdfOpenKey = (query: ReturnType<typeof pdfQuery>) => [...query.queryKey, 'open'] as const;

/**
 * Each open needs its own permission check. A prefetch can supply a recent
 * URL for the same revision, but never the document or permission to open it.
 * The lesson passes this one result through to the canvas, including retries.
 */
export function usePdf(target: PdfTarget, seed?: PdfReadResult) {
  const client = useQueryClient();
  const openId = useId();
  const { academyId, materialId, preview, exerciseMaterialId } = target;
  const query = useMemo(() => pdfQuery({ academyId, materialId, preview, exerciseMaterialId }),
    [academyId, materialId, preview, exerciseMaterialId]);
  const read = useQuery({
    ...query,
    queryKey: [...pdfOpenKey(query), openId],
    gcTime: 0,
    staleTime: Infinity,
    initialData: () => {
      if (!seed) return undefined;
      const recent = client.getQueryState(query.queryKey);
      if (recent?.data && recent.data.pdf.revision === seed.pdf.revision &&
          Date.now() - recent.dataUpdatedAt < PDF_LINK_FRESH_MS)
        return { ...seed, url: recent.data.url };
      return seed;
    },
  });
  const { data } = read;
  const { queryKey } = query;
  useEffect(() => {
    // Reusing a link does not extend its lifetime.
    if (data && client.getQueryData(queryKey)?.url !== data.url) client.setQueryData(queryKey, data);
  }, [client, data, queryKey]);
  return read;
}
