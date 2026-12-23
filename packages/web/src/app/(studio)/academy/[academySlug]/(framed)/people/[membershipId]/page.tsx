import type { AcademyProfileResponse } from '@cove/shared';

import { requireAcademyRoute } from '@/lib/academy-route';
import { PageTranslationsProvider } from '@/i18n';
import { initTranslations } from '@/i18n/init-translations';
import { profileNamespaces } from '@/i18n/namespaces';
import { getLocale } from '@/i18n/server/get-locale';
import { getServerTranslation } from '@/i18n/server/get-server-translation';

import { BackLink } from '@/components/studio/back-link';
import { StudioPage } from '@/app/(studio)/academy/[academySlug]/(framed)/_components/studio-page';
import { backTo } from '@/lib/back-to';
import {
  canManageAcademy,
  canManageStudentCredentials,
} from '@/lib/academy-access-state';
import { createServerORPCClient } from '@/lib/orpc-server';
import { resumeIfSessionEnded } from '@/lib/route-read';
import { MemberProfileEditor } from './_components/member-profile-editor';
import { pageTitle } from '@/lib/page-title';

/**
 * A manager's route into one member's academy profile.
 *
 * Academy-scoped in the path as well as in the API, so a membership ID from
 * another academy has nowhere to be typed. Whether the caller may actually
 * open it is decided by `academyProfile.getForManager` and nowhere else — this
 * page renders a denial as readily as it renders a form.
 */
/**
 * The one read this page needs, made during the server render.
 *
 * Null on failure: the editor then asks again itself, and shows the refusal or
 * the fault where the profile would have been.
 */
async function readProfile(
  academyId: string,
  membershipId: string,
): Promise<AcademyProfileResponse | null> {
  try {
    return await createServerORPCClient().academyProfile.getForManager({ academyId, membershipId });
  } catch (error) {
    await resumeIfSessionEnded(error);
    return null;
  }
}

export const generateMetadata = pageTitle('profile', 'manager.title');

export default async function MemberProfilePage({
  params,
}: {
  params: Promise<{ academySlug: string; membershipId: string }>;
}) {
  const { academySlug, membershipId } = await params;
  const { academyId, roles } = await requireAcademyRoute(academySlug);
  const { t } = await getServerTranslation(['profile']);
  // The back link names its destination with the sidebar's own word for it.
  const { t: tNav } = await getServerTranslation(['nav']);
  const locale = await getLocale();
  const { resources } = await initTranslations(locale, profileNamespaces);
  const profile = await readProfile(academyId, membershipId);

  return (
    <StudioPage
      back={
        <BackLink
          href={backTo.academyPerson(academySlug)}
          label={tNav('link.members')}
        />
      }
      showPageHeading={false}
      bleed
      title={t('manager.title')}
    >
      <PageTranslationsProvider
        locale={locale}
        namespaces={profileNamespaces}
        resources={resources}
      >
        <div className="mx-auto w-full max-w-3xl">
          <MemberProfileEditor
            academyId={academyId}
            canManagePassword={canManageStudentCredentials(roles)}
            canManageRoles={canManageAcademy(roles)}
            initialProfile={profile}
            membershipId={membershipId}
          />
        </div>
      </PageTranslationsProvider>
    </StudioPage>
  );
}
