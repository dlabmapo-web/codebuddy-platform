import { notFound } from 'next/navigation';

import { BackLink } from '@/components/studio/back-link';
import { getServerTranslation } from '@/i18n/server/get-server-translation';
import { createServerORPCClient } from '@/lib/orpc-server';

import { PlatformShell } from '../../_components/platform-shell';
import { userDisplayName } from '../../_lib/user-view';
import { UserDetail } from './_components/user-detail';
import { readOrAbsent } from '@/lib/route-read';
import { pageTitle } from '@/lib/page-title';

export const generateMetadata = pageTitle('platform-users', 'title');

/**
 * One account.
 *
 * `notFound()` when the API says there is no such account: an operator
 * arrives here from a row they just clicked, so that is a stale link or an id
 * typed by hand. A read that failed is not that answer and goes to the error
 * page with a retry.
 */
export default async function PlatformUserPage({
  params,
}: {
  params: Promise<{ userId: string }>;
}) {
  const { userId } = await params;
  const { t } = await getServerTranslation(['platform-users']);

  const person = await readOrAbsent(
    createServerORPCClient().platformUsers.get({ userId }),
  );
  if (!person) notFound();

  return (
    <PlatformShell
      back={<BackLink href="/admin/users" label={t('back')} />}
      bleed
      description={t('detail.subtitle')}
      title={userDisplayName(person)}
    >
      <UserDetail person={person} />
    </PlatformShell>
  );
}
