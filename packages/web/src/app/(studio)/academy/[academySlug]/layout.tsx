import { requireAcademyOrLobbyRoute } from '@/lib/academy-route';
import { AcademyRouteProvider } from '@/components/studio/academy-route-provider';
import { ContentBasePathProvider } from '@/components/studio/content-base-path-provider';
import { StudentPresenceProvider } from '@/lib/monitoring/student-presence';

export default async function AcademyLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ academySlug: string }>;
}) {
  const { academySlug } = await params;
  const { academyId, role, via } = await requireAcademyOrLobbyRoute(academySlug);
  const scoped = (
    <AcademyRouteProvider academySlug={academySlug}>
      <ContentBasePathProvider academySlug={academySlug} surface="academy">
        {children}
      </ContentBasePathProvider>
    </AcademyRouteProvider>
  );

  if (via !== 'membership' || role !== 'STUDENT') return scoped;
  return (
    <StudentPresenceProvider academyId={academyId}>
      {scoped}
    </StudentPresenceProvider>
  );
}
