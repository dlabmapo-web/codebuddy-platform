import { rolesHavePermission, roleCanMonitor } from '@cove/shared';
import { requireAcademyRoute } from '@/lib/academy-route';
import { PageTranslationsProvider } from '@/i18n';
import { initTranslations } from '@/i18n/init-translations';
import { getLocale } from '@/i18n/server/get-locale';
import { PdfLesson } from '@/components/pdf/pdf-lesson';
import { readLessonMedia } from '@/lib/lesson-media-server';
import { titledLessonMetadata } from '../../lesson-metadata';

export const generateMetadata = titledLessonMetadata(async (academyId, materialId) =>
  (await readLessonMedia('documents', academyId, materialId))?.data.title);

export default async function PdfLessonPage({
  params,
  searchParams,
}: {
  params: Promise<{ academySlug: string; materialId: string }>;
  searchParams: Promise<{ classId?: string }>;
}) {
  const { academySlug, materialId } = await params;
  const identity = await requireAcademyRoute(academySlug);
  const { academyId } = identity;
  const locale = await getLocale();
  const namespaces = ['content', 'errors', 'practice', 'manual', 'learn', 'pdf-practice'] as const;
  // Read during the render, so the reader starts with the PDF's link in hand.
  const [{ resources }, initial] = await Promise.all([
    initTranslations(locale, namespaces),
    readLessonMedia('documents', academyId, materialId),
  ]);
  return (
    <PageTranslationsProvider
      locale={locale}
      namespaces={namespaces}
      resources={resources}
    >
      <PdfLesson
        key={materialId}
        academyId={academyId}
        initial={initial ?? undefined}
        permissions={{ canAuthor: identity.via !== 'platform' && rolesHavePermission(identity.roles, 'curriculum.manage'), canTutor: identity.via === 'membership' && identity.roles.some(roleCanMonitor) }}
        materialId={materialId}
        classId={(await searchParams).classId}
      />
    </PageTranslationsProvider>
  );
}
