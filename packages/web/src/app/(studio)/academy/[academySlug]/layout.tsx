import { requireAcademyOrLobbyRoute } from '@/lib/academy-route';
import { AcademyRouteProvider } from '@/components/studio/academy-route-provider';
import { ContentBasePathProvider } from '@/components/studio/content-base-path-provider';
import { getAcademyLocalePolicy } from '@/i18n/server/get-locale';
import { StudioLayoutTranslations } from '@/i18n/server/studio-layout-translations';
import { StudentPresenceProvider } from '@/lib/monitoring/student-presence';

export default async function AcademyLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ academySlug: string }>;
}) {
  const { academySlug } = await params;
  const [{ academyId, role, via }, policy] = await Promise.all([
    requireAcademyOrLobbyRoute(academySlug), getAcademyLocalePolicy(academySlug),
  ]);
  const scoped = (
    <AcademyRouteProvider academySlug={academySlug}>
      <ContentBasePathProvider academySlug={academySlug} surface="academy">
        {children}
      </ContentBasePathProvider>
    </AcademyRouteProvider>
  );

  return (
    <StudioLayoutTranslations policy={policy}>
      {via === 'membership' && role === 'STUDENT' ? <StudentPresenceProvider academyId={academyId}>{scoped}</StudentPresenceProvider> : scoped}
    </StudioLayoutTranslations>
  );
}
