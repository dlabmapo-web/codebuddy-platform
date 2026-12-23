import { ClassroomPage } from '@/components/classroom/classroom-page';
import { resolveAcademyRoute } from '@/lib/academy-route';
import { titleFrom } from '@/lib/page-title';
import { readClassWorkspaceRoster } from '@/lib/class-workspace-server';
export function generateMetadata({ params }: { params: Promise<{ academySlug: string; classId: string }> }) {
  return titleFrom(async () => {
    const { academySlug, classId } = await params;
    const identity = await resolveAcademyRoute(academySlug);
    return identity && (await readClassWorkspaceRoster(identity.academyId, classId)).class.name;
  });
}

export default async function Page({ params }: { params: Promise<{ academySlug: string; classId: string; materialId: string }> }) {
  return <ClassroomPage {...await params} />;
}
