'use client';

import { useClassroom } from '@/components/classroom/classroom-context';
import { useQuery } from '@tanstack/react-query';
import { toNavigatorContext, workspaceMaterialSequence, type LearnCourseOutline } from '@cove/shared';
import { useRouter } from 'next/navigation';
import { orpc } from '@/lib/orpc';
import type { NextMaterial } from '@/lib/workspace/load-ahead';
import { useNextMaterialAhead } from '@/lib/workspace/use-load-ahead';
import { routes } from '@/lib/routes';
import { useAcademySlug } from '@/components/studio/academy-route-provider';

export function useMaterialNavigation({ academyId, courseId, materialId, classId, preview, initialOutline, materials = [] }: {
  academyId: string; courseId?: string; materialId: string; classId?: string; preview?: boolean;
  initialOutline?: LearnCourseOutline;
  materials?: ReadonlyArray<{ materialId: string; title: string; type: string }>;
}) {
  const classroom = useClassroom();
  const slug = useAcademySlug();
  const router = useRouter();
  const query = useQuery({
    queryKey: ['material-navigation', academyId, courseId, classId, Boolean(preview)],
    queryFn: () => orpc.learn.getCourseOutline({ academyId, courseId: courseId!, classId, preview: preview || undefined }),
    initialData: initialOutline,
    enabled: !classroom && Boolean(courseId), retry: false, staleTime: 30_000,
  });
  const context = query.data ? toNavigatorContext(query.data, materialId) : null;
  const sequence = context ? workspaceMaterialSequence(context) : materials;
  const index = sequence.findIndex(item => item.materialId === materialId);
  useNextMaterialAhead(index >= 0 ? sequence[index + 1] as NextMaterial | undefined : null, { academyId, classId }, { enabled: !classroom && !preview });
  if (classroom) {
    const index = classroom.materials.findIndex(item => item.id === materialId);
    return { context: null, failed: false, unavailable: false, retry: () => undefined,
      courseHref: classroom.exitHref,
      previous: index > 0 ? { href: classroom.materialHref(classroom.materials[index - 1].id) } : null,
      next: index >= 0 && index + 1 < classroom.materials.length ? { href: classroom.materialHref(classroom.materials[index + 1].id) } : null,
      index: index + 1, total: classroom.materials.length,
      navigate: (id: string) => { if (classroom.materials.some(item => item.id === id)) void classroom.navigate(classroom.materialHref(id)); },
    };
  }
  const unavailable = Boolean(query.data && !context);
  const href = (item: { materialId: string; type: string }) => routes.academyLearnMaterial(slug, item.materialId, item.type, { classId, preview: preview || undefined });
  return {
    context, failed: query.isError || unavailable, unavailable, retry: () => void query.refetch(),
    courseHref: courseId ? routes.academyLearnCourse(slug, courseId, { classId }) : routes.academyLearnClasses(slug),
    previous: index > 0 ? { href: href(sequence[index - 1]) } : null,
    next: index >= 0 && index + 1 < sequence.length ? { href: href(sequence[index + 1]) } : null,
    index: index + 1, total: sequence.length,
    navigate: (id: string) => { const item = sequence.find(item => item.materialId === id); if (item) router.push(href(item)); },
  };
}
