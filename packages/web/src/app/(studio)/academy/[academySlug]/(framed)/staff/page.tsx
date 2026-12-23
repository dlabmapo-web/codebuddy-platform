import { notFound } from 'next/navigation';

import type { StaffRosterPage } from '@cove/shared';
import {
  parseStaffRosterQuery,
  serializeStaffRosterQuery,
  teachersOnly,
} from '@cove/shared';

import { StudioPage } from '@/app/(studio)/academy/[academySlug]/(framed)/_components/studio-page';
import { PageTranslationsProvider } from '@/i18n';
import { initTranslations } from '@/i18n/init-translations';
import { peopleRosterNamespaces } from '@/i18n/namespaces';
import { getLocale } from '@/i18n/server/get-locale';
import { getServerTranslation } from '@/i18n/server/get-server-translation';
import { canReadAcademyMembers } from '@/lib/academy-access-state';
import { requireAcademyRoute } from '@/lib/academy-route';
import { createServerORPCClient, getAccount } from '@/lib/orpc-server';

import { StaffRoster } from './_components/staff-roster';
import { pageTitle } from '@/lib/page-title';

export const generateMetadata = pageTitle('people-rosters', 'teachers.title');

/**
 * Everyone who teaches here, rendered on the server for the query the URL asks
 * for. See the Students page for why a failed read is left to the client
 * rather than rendered as an empty roster.
 *
 * `teachersOnly` is applied to the fetch and not to the key: the address holds
 * the reader's own state — their search, their sort, their page — and the
 * subject of the page is not one of those things.
 */
export default async function StaffPage({
  params,
  searchParams,
}: {
  params: Promise<{ academySlug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { academySlug } = await params;
  const { academyId, roles } = await requireAcademyRoute(academySlug);
  if (!canReadAcademyMembers(roles)) notFound();

  const locale = await getLocale();
  const [{ t }, { resources }] = await Promise.all([
    getServerTranslation(['people-rosters']),
    initTranslations(locale, peopleRosterNamespaces),
  ]);

  const query = parseStaffRosterQuery(await searchParams);
  // The account is already read for this request's layout (React cache).
  const [page, viewerUserId] = await Promise.all([
    createServerORPCClient()
      .academyPeople.staff({ academyId, ...teachersOnly(query) })
      .catch((): StaffRosterPage | null => null),
    getAccount().then(({ user }) => user.id).catch(() => undefined),
  ]);

  return (
    <StudioPage
      description={t('teachers.description')}
      title={t('teachers.title')}
    >
      <PageTranslationsProvider
        locale={locale}
        namespaces={peopleRosterNamespaces}
        resources={resources}
      >
        <StaffRoster
          academyId={academyId}
          viewerUserId={viewerUserId}
          initialData={page}
          initialKey={serializeStaffRosterQuery(query)}
        />
      </PageTranslationsProvider>
    </StudioPage>
  );
}
