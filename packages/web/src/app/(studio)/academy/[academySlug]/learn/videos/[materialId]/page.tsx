import { rolesHavePermission, roleCanMonitor } from '@cove/shared';
import { requireAcademyRoute } from '@/lib/academy-route';
import { readLessonMedia } from '@/lib/lesson-media-server';
import { VideoLesson } from '@/components/video/video-lesson';

export default async function Page({ params, searchParams }: {
  params: Promise<{ academySlug: string; materialId: string }>;
  searchParams: Promise<{ classId?: string; preview?: string }>;
}) {
  const [{ academySlug, materialId }, query] = await Promise.all([params, searchParams]);
  const identity = await requireAcademyRoute(academySlug);
  const { academyId } = identity;
  const preview = query.preview === 'true';
  const initial = await readLessonMedia('videos', academyId, materialId, { classId: query.classId, preview });
  return <VideoLesson key={materialId} academyId={academyId} materialId={materialId} classId={query.classId}
    preview={preview} initial={initial ?? undefined} permissions={{
      canAuthor: identity.via !== 'platform' && rolesHavePermission(identity.roles, 'curriculum.manage'),
      canTutor: identity.via === 'membership' && identity.roles.some(roleCanMonitor),
    }} />;
}
