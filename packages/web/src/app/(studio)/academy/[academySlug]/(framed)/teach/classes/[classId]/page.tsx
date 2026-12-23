import Link from 'next/link';
import { BadgeCheck, Presentation } from 'lucide-react';
import { requireAcademyRoute, resolveAcademyRoute } from '@/lib/academy-route';
import type { MonitoringClassRoster } from '@cove/shared';
import { notFound } from 'next/navigation';

import { getServerTranslation } from '@/i18n/server/get-server-translation';
import { createServerORPCClient } from '@/lib/orpc-server';

import { BackLink } from '@/components/studio/back-link';
import { canManageClasses } from '@/lib/academy-access-state';
import { routes } from '@/lib/routes';
import { backTo } from '@/lib/back-to';
import { LiveRoster } from './_components/live-roster';
import { ClassManagementLink } from './_components/class-management-link';
import { refuse } from '@/lib/route-read';
import { titleFrom } from '@/lib/page-title';
import { readClassWorkspaceRoster } from '@/lib/class-workspace-server';

export function generateMetadata({ params }: { params: Promise<{ academySlug: string; classId: string }> }) {
  return titleFrom(async () => {
    const { academySlug, classId } = await params;
    const identity = await resolveAcademyRoute(academySlug);
    return identity && (await readClassWorkspaceRoster(identity.academyId, classId)).class.name;
  });
}

/**
 * One assigned class, live.
 *
 * Denial and absence are the same answer here: a teacher who is not assigned
 * to this class must not be able to tell it apart from a class that does not
 * exist, so both land on the not-found page.
 */
export default async function LiveClassPage({
  params,
}: {
  params: Promise<{ academySlug: string; classId: string }>;
}) {
  const { academySlug, classId } = await params;
  const { academyId, roles } = await requireAcademyRoute(academySlug);
  // The back link names its destination with the sidebar's own word for it.
  const { t: tNav } = await getServerTranslation(['nav', 'monitoring', 'classroom']);
  const { t: tExam } = await getServerTranslation(['exam']);
  let roster: MonitoringClassRoster | null = null;
  try {
    roster = await readClassWorkspaceRoster(academyId, classId);
  } catch (error) {
    return refuse(error);
  }
  if (!roster) notFound();

  return (
    <LiveRoster
      academyId={academyId}
      initialRoster={roster}
      serverReadToken={crypto.randomUUID()}
      actions={<>
        <Link href={routes.academyClassroom(academySlug, classId)} prefetch={false}
          className="inline-flex min-h-10 items-center justify-center gap-2 rounded-lg bg-brand px-4 py-2 text-sm font-semibold text-on-brand transition-colors hover:bg-brand-deep focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand">
          <Presentation aria-hidden className="size-4" />{tNav('classroom:enter')}
        </Link>
        <Link href={routes.academyTeachClassTests(academySlug, classId)} prefetch={false}
          className="inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border border-border bg-card px-4 py-2 text-sm font-semibold text-ink transition-colors hover:border-brand hover:text-brand">
          <BadgeCheck aria-hidden className="size-4" />{tExam('results.tab')}
        </Link>
        {canManageClasses(roles) ? (
        <ClassManagementLink
          href={`${routes.academyClass(academySlug, classId)}?from=teaching`}
          label={tNav('monitoring:roster.edit_class')}
        />
      ) : null}</>}
      back={
        <BackLink
          href={backTo.academyTeachClass(academySlug)}
          label={tNav('link.enter_my_classes')}
        />
      }
    />
  );
}
