'use client';

import { FileText } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Skeleton } from '@/components/studio/skeletons';
import { LoadingBadge } from '@/components/workspace/material-loading';

/** A page outline while a PDF arrives, with how much of it has been downloaded once that is known. */
export function PdfLoading({ progress }: { progress?: number }) {
  const { t } = useTranslation('content');
  const known = progress !== undefined && progress > 0 && progress < 100;
  return (
    <div aria-busy="true" className="flex h-full min-h-72 w-full items-center justify-center p-4" data-pdf-loading data-testid="pdf-loading">
      <div className="relative flex aspect-[4/3] w-full max-w-2xl flex-col gap-4 rounded-lg border border-border bg-card p-8 shadow-sm">
        <Skeleton className="h-6 w-1/2" />
        <Skeleton className="h-3.5 w-full" />
        <Skeleton className="h-3.5 w-4/5" />
        <Skeleton className="min-h-0 w-full flex-1 rounded-lg" />
        <div className="absolute inset-0 grid place-items-center">
          <LoadingBadge icon={FileText} label={t('pdf.loading')} detail={known ? `${progress}%` : undefined} />
        </div>
      </div>
    </div>
  );
}
