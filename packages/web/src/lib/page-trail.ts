'use client';

import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';

// Kept in memory, so a fresh load or a new tab has come from nowhere.
let trail: { current: string | null; previous: string | null } = { current: null, previous: null };

/** Mounted once, above every page. */
export function useRecordPageTrail() {
  const pathname = usePathname();
  useEffect(() => {
    if (trail.current !== pathname) trail = { current: pathname, previous: trail.current };
  }, [pathname]);
}

/** The page the reader was on immediately before this one, fixed on arrival. */
export function useCameFrom(): string | null {
  const pathname = usePathname();
  // A page can render before its own address is recorded, or after it when a
  // loading state was shown first.
  const [cameFrom] = useState(() => (trail.current === pathname ? trail.previous : trail.current));
  return cameFrom;
}

type Outline<Lecture> = { modules: ReadonlyArray<{ id: string; lectures: readonly Lecture[] }> };

/**
 * Where in a course an address points: every lesson and editor address names
 * its lecture or its material. Null for a page outside the course.
 */
export function placeOnPath<Lecture extends { id: string }>(
  { modules }: Outline<Lecture>,
  path: string | null,
  materialIds: (lecture: Lecture) => readonly string[],
): { moduleId: string; lectureId: string; materialId: string | null } | null {
  if (!path) return null;
  const named = new Set(path.split('/'));
  for (const courseModule of modules) {
    for (const lecture of courseModule.lectures) {
      const materialId = materialIds(lecture).find((id) => named.has(id)) ?? null;
      if (materialId || named.has(lecture.id)) {
        return { moduleId: courseModule.id, lectureId: lecture.id, materialId };
      }
    }
  }
  return null;
}
