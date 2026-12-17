'use client';

import { useSearchParams } from 'next/navigation';
import type { ReactNode } from 'react';
import { LearnOutlineProvider } from '@/components/workspace/learn-outline';

export default function LearnLayout({ children }: { children: ReactNode }) {
  const search = useSearchParams();
  const scope = search.get('preview') === 'true' ? 'preview' : search.get('classId') ?? 'personal';
  return <LearnOutlineProvider scope={scope}>{children}</LearnOutlineProvider>;
}
