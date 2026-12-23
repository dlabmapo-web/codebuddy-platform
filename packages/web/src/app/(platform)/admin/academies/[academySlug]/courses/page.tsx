import { notFound } from 'next/navigation';

import { CoursesManager } from '@/app/(studio)/academy/[academySlug]/(framed)/content/courses/_components/courses-manager';
import { BackLink } from '@/components/studio/back-link';
import { PageTranslationsProvider } from '@/i18n';
import { initTranslations } from '@/i18n/init-translations';
import { destructiveNamespaces } from '@/i18n/namespaces';
import { getLocale } from '@/i18n/server/get-locale';
import { getServerTranslation } from '@/i18n/server/get-server-translation';
import { requirePlatformAcademyRoute } from '@/lib/academy-route';
import { javaAuthoringAllowed } from '@cove/shared';
import { canOfferArduino } from '@/lib/arduino/authoring';
import { createPlatformServerORPCClient } from '@/lib/orpc-server';
import { routes } from '@/lib/routes';

import { PlatformShell } from '../../../_components/platform-shell';
import { readOrAbsent } from '@/lib/route-read';
import { pageTitle } from '@/lib/page-title';

export const generateMetadata = pageTitle('courses', 'title');

export default async function PlatformAcademyCoursesPage({
  params,
}: {
  params: Promise<{ academySlug: string }>;
}) {
  const { academySlug } = await params;
  const { academyId } = await requirePlatformAcademyRoute(academySlug);
  const client = createPlatformServerORPCClient();
  const [academy, coursesResult] = await Promise.all([
    readOrAbsent(client.platformAcademies.get({ academyId })),
    client.academyCourses.list({ academyId }).catch(() => null),
  ]);
  if (!academy) notFound();

  const { t } = await getServerTranslation(['courses']);
  const locale = await getLocale();
  const { resources } = await initTranslations(locale, destructiveNamespaces);

  return (
    <PlatformShell
      back={
        <BackLink
          href={routes.adminAcademy(academySlug)}
          label={academy.name}
        />
      }
      bleed
      description={t('description')}
      title={t('title')}
    >
      <PageTranslationsProvider
        locale={locale}
        namespaces={destructiveNamespaces}
        resources={resources}
      >
        {coursesResult ? (
          <CoursesManager
            academyId={academyId}
            arduinoAvailable={canOfferArduino(academyId)}
            javaAvailable={javaAuthoringAllowed(academyId, process.env.JAVA_AUTHORING_ACADEMIES, process.env.NODE_ENV, process.env.JAVA_ALL_ACADEMIES_ENABLED)}
            canEdit
            initialCourses={coursesResult.courses}
          />
        ) : (
          <Unavailable
            body={t('forbidden_body')}
            title={t('forbidden_title')}
          />
        )}
      </PageTranslationsProvider>
    </PlatformShell>
  );
}

function Unavailable({ body, title }: { body: string; title: string }) {
  return (
    <div className="rounded-card border border-danger/25 bg-danger/5 p-5">
      <h2 className="text-[15px] font-bold text-danger">{title}</h2>
      <p className="mt-1.5 text-[14px] leading-6 text-sub">{body}</p>
    </div>
  );
}
