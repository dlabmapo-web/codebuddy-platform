import { requireAcademyRoute } from '@/lib/academy-route';
import { PageTranslationsProvider } from '@/i18n';
import { initTranslations } from '@/i18n/init-translations';
import { destructiveNamespaces } from '@/i18n/namespaces';
import { getLocale } from '@/i18n/server/get-locale';
import { getServerTranslation } from '@/i18n/server/get-server-translation';
import { isAccessDeniedError } from '@/lib/api-errors';
import { resumeIfSessionEnded } from '@/lib/route-read';
import { createServerORPCClient } from '@/lib/orpc-server';

import { StudioPage } from '@/app/(studio)/academy/[academySlug]/(framed)/_components/studio-page';
import { ClassesManager } from './_components/classes-manager';
import { pageTitle } from '@/lib/page-title';

export const generateMetadata = pageTitle('classes', 'title');

/**
 * Reaching this list at all means `classes.manage`, so the page has no further
 * role branching. The failure branch does have to tell two cases apart: a
 * genuine permission answer, and the server not answering — reporting a schema
 * or connection fault as "you do not have permission" sends a Manager to ask
 * for a role they already hold.
 */
export default async function ClassesPage({
  params,
}: {
  params: Promise<{ academySlug: string }>;
}) {
  const { academySlug } = await params;
  const { academyId } = await requireAcademyRoute(academySlug);
  const { t } = await getServerTranslation(['classes']);
  let classes = null;
  let denied = false;

  try {
    const result = await createServerORPCClient().academyClasses.list({
      academyId,
    });
    classes = result.classes;
  } catch (error) {
    await resumeIfSessionEnded(error);
    denied = isAccessDeniedError(error);
  }

  const locale = await getLocale();
  const { resources: destructiveResources } = await initTranslations(
    locale,
    destructiveNamespaces,
  );

  return (
    <PageTranslationsProvider
      locale={locale}
      namespaces={destructiveNamespaces}
      resources={destructiveResources}
    >
    <StudioPage
      bleed
      title={t('title')}
    >
      {classes ? (
        <ClassesManager academyId={academyId} initialClasses={classes} />
      ) : (
        <div className="rounded-card border border-danger/25 bg-danger/5 p-5">
          <h2 className="text-[15px] font-bold text-danger">
            {denied ? t('forbidden_title') : t('unavailable_title')}
          </h2>
          <p className="mt-1.5 text-[14px] leading-6 text-sub">
            {denied ? t('forbidden_body') : t('unavailable_body')}
          </p>
        </div>
      )}
    </StudioPage>
    </PageTranslationsProvider>
  );
}
