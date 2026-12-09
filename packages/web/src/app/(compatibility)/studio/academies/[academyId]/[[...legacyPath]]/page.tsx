import { notFound, redirect, RedirectType } from 'next/navigation';

import {
  legacyAcademyDestination,
  legacyAcademySlug,
} from '@/lib/legacy-academy-route';
import { getAccount } from '@/lib/orpc-server';
import { readOrRefuse } from '@/lib/route-read';

export default async function LegacyAcademyPage({
  params,
}: {
  params: Promise<{ academyId: string; legacyPath?: string[] }>;
}) {
  const { academyId, legacyPath } = await params;
  // Session ended: sign in and come back to this link. A failed read is the
  // error page, not the login form.
  const account = await readOrRefuse(getAccount());

  const academySlug = legacyAcademySlug(account, academyId);
  if (!academySlug) {
    notFound();
  }

  redirect(
    legacyAcademyDestination(academySlug, legacyPath),
    RedirectType.replace,
  );
}
