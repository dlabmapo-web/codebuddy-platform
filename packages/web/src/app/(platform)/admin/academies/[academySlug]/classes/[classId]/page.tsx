import Link from 'next/link';
import { notFound } from 'next/navigation';

import { PlatformShell } from '@/app/(platform)/admin/_components/platform-shell';
import { ClassDetailManager } from '@/app/(studio)/academy/[academySlug]/(framed)/classes/[classId]/_components/class-detail-manager';
import { BackLink } from '@/components/studio/back-link';
import { createContentPaths } from '@/components/studio/content-paths';
import { PageTranslationsProvider } from '@/i18n';
import { initTranslations } from '@/i18n/init-translations';
import { pointsNamespaces } from '@/i18n/namespaces';
import { getLocale } from '@/i18n/server/get-locale';
import { getServerTranslation } from '@/i18n/server/get-server-translation';
import { consoleBackTarget } from '@/app/(platform)/admin/_lib/back-target';
import { requirePlatformAcademyRoute } from '@/lib/academy-route';
import { isAccessDeniedError } from '@/lib/api-errors';
import { createPlatformServerORPCClient } from '@/lib/orpc-server';
import { readOrAbsent, resumeIfSessionEnded } from '@/lib/route-read';
import { pageTitle } from '@/lib/page-title';

export const generateMetadata = pageTitle('classes', 'title');

export default async function PlatformClassDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ academySlug: string; classId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { academySlug, classId } = await params;
  const { from } = await searchParams;
  const { academyId } = await requirePlatformAcademyRoute(academySlug);
  const client = createPlatformServerORPCClient();
  // Requested beside the academy read rather than after it; consulted only
  // once the academy is known to exist.
  const detailRequest = client.academyClasses.get({ academyId, classId }).then(
    (detail) => ({ detail, denied: false, failure: null }),
    (failure: unknown) => ({ detail: null, denied: isAccessDeniedError(failure), failure }),
  );
  const academy = await readOrAbsent(client.platformAcademies.get({ academyId }));
  if (!academy) notFound();

  const { t } = await getServerTranslation(['classes', 'platform-content']);
  const contentPaths = createContentPaths(academySlug, 'console');
  const { detail, denied, failure } = await detailRequest;
  // Checked here, not in the handler, so the read never rejects unawaited.
  await resumeIfSessionEnded(failure);

  const locale = await getLocale();
  const { resources } = await initTranslations(locale, pointsNamespaces);

  const back = consoleBackTarget(
    from,
    {
      courses: t('platform-content:lens.courses'),
      classes: t('platform-content:lens.classes'),
    },
    {
    href: contentPaths.classes(),
    label: academy.name,
    },
  );

  return (
    <PlatformShell
      back={<BackLink href={back.href} label={back.label} />}
      bleed
      showPageHeading={!detail}
      title={detail?.name ?? t('title')}
    >
      {detail ? (
        <PageTranslationsProvider
          locale={locale}
          namespaces={pointsNamespaces}
          resources={resources}
        >
          <ClassDetailManager
            academyId={academyId}
            // These flags expose controls; every mutation is still authorized
            // by the API against the platform Manager permission set.
            canAssignCourses
            canAssignTeacher
            canEnroll
            canSetSchedule
            initialDetail={detail}
          />
        </PageTranslationsProvider>
      ) : (
        <div className="rounded-card border border-danger/25 bg-danger/5 p-5">
          <h2 className="text-[15px] font-bold text-danger">
            {denied ? t('detail.not_found_title') : t('unavailable_title')}
          </h2>
          <p className="mt-1.5 text-[14px] leading-6 text-sub">
            {denied ? t('detail.not_found_body') : t('unavailable_body')}
          </p>
          <Link
            className="mt-3 inline-flex text-[14px] font-bold text-brand hover:underline"
            href={contentPaths.classes()}
          >
            {t('detail.back')}
          </Link>
        </div>
      )}
    </PlatformShell>
  );
}
