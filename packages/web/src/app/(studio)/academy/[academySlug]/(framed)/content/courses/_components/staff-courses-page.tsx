import { requireAcademyRoute } from '@/lib/academy-route';
import { javaAuthoringAllowed } from '@cove/shared';
import { canOfferArduino } from '@/lib/arduino/authoring';
import { StudioPage } from '@/app/(studio)/academy/[academySlug]/(framed)/_components/studio-page';
import { PageTranslationsProvider } from '@/i18n';
import { initTranslations } from '@/i18n/init-translations';
import {
  academyLibraryNamespaces,
  contentNamespaces,
  destructiveNamespaces,
} from '@/i18n/namespaces';
import { getLocale } from '@/i18n/server/get-locale';
import { getServerTranslation } from '@/i18n/server/get-server-translation';
import { createServerORPCClient, getAcademyFeatures } from '@/lib/orpc-server';
import {
  canManageContent,
} from '@/lib/academy-access-state';
import { CoursesManager } from './courses-manager';

export async function StaffCoursesPage({
  params,
}: {
  params: Promise<{ academySlug: string }>;
}) {
  const { academySlug } = await params;
  // The role comes from the guard, which resolves it from a membership or from
  // a platform operator's chosen view. Re-deriving it from `auth.me` hid every
  // write control from an operator the API would have allowed.
  const { academyId, roles } = await requireAcademyRoute(academySlug);
  const { t } = await getServerTranslation(['courses']);
  let courses = null;
  let canEdit = false;
  let aiTeacherAvailable = false;

  try {
    const client = createServerORPCClient();
    // The features are the studio chrome's own read, shared through `cache`.
    const [result, features] = await Promise.all([
      client.academyCourses.list({ academyId }),
      getAcademyFeatures(academyId).catch(() => ({ features: [] })),
    ]);
    courses = result.courses;
    canEdit = canManageContent(roles);
    aiTeacherAvailable = features.features.some((item) => item.feature === 'AI_ASSISTANT' && item.isEnabled);
  } catch {
    // The permission-aware state is rendered below.
  }

  const locale = await getLocale();
  // The library's vocabulary rides with this page because its rows carry the
  // provenance chips — not with every page, which is why it is not in
  // `courses`.
  // `contentNamespaces` too. This provider replaces the instance the content
  // layout mounts rather than adding to it, and the table's rows open the
  // visibility confirmation, whose copy lives in `content`.
  const pageNamespaces = [
    ...contentNamespaces,
    ...destructiveNamespaces,
    ...academyLibraryNamespaces,
  ] as const;
  const { resources: destructiveResources } = await initTranslations(
    locale,
    pageNamespaces,
  );

  return (
    <PageTranslationsProvider
      locale={locale}
      namespaces={pageNamespaces}
      resources={destructiveResources}
    >
    <StudioPage
      bleed
      title={t('title')}
    >
      {courses ? (
        <CoursesManager
          academyId={academyId}
          arduinoAvailable={canOfferArduino(academyId)}
          javaAvailable={javaAuthoringAllowed(academyId, process.env.JAVA_AUTHORING_ACADEMIES, process.env.NODE_ENV, process.env.JAVA_ALL_ACADEMIES_ENABLED)}
          aiTeacherAvailable={aiTeacherAvailable}
          canEdit={canEdit}
          initialCourses={courses}
        />
      ) : (
        <div className="rounded-card border border-danger/25 bg-danger/5 p-5">
          <h2 className="text-[15px] font-bold text-danger">
            {t('forbidden_title')}
          </h2>
          <p className="mt-1.5 text-[14px] leading-6 text-sub">
            {t('forbidden_body')}
          </p>
        </div>
      )}
    </StudioPage>
    </PageTranslationsProvider>
  );
}
