import type { LearnCourseOutline } from '@cove/shared';

export function filterCourseModules(
  outline: LearnCourseOutline,
  query: string,
) {
  const needle = query.trim().toLocaleLowerCase();
  if (!needle) return outline.modules;

  return outline.modules
    .map((module) => ({
      ...module,
      lectures: module.lectures
        .map((lecture) => ({
          ...lecture,
          explanations: lecture.explanations?.filter(e => e.title.toLocaleLowerCase().includes(needle)),
          videos:lecture.videos?.filter(v=>v.title.toLowerCase().includes(query.toLowerCase())),
          manualMaterials:lecture.manualMaterials?.filter(m=>m.title.toLowerCase().includes(query.toLowerCase())),
          documents: lecture.documents?.filter((document) =>
            document.title.toLocaleLowerCase().includes(needle),
          ),
          exercises: lecture.exercises.filter((exercise) =>
            exercise.title.toLocaleLowerCase().includes(needle),
          ),
        }))
        .filter(
          (lecture) =>
            (lecture.explanations?.length ?? 0) > 0 || lecture.exercises.length > 0 || (lecture.manualMaterials?.length??0)>0 ||
            (lecture.documents?.length ?? 0) > 0 || (lecture.videos?.length??0)>0,
        ),
    }))
    .filter((module) => module.lectures.length > 0);
}

export function toggleCollapsedId(current: Set<string>, id: string) {
  const next = new Set(current);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  return next;
}

export function isOutlineItemExpanded({
  collapsedIds,
  forceExpanded,
  id,
}: {
  collapsedIds: Set<string>;
  forceExpanded: boolean;
  id: string;
}) {
  return forceExpanded || !collapsedIds.has(id);
}

export function formatProblemOutlineNumber(
  modulePosition: number,
  lecturePosition: number,
  problemPosition: number,
) {
  return `${modulePosition}-${lecturePosition}-${problemPosition}`;
}

/**
 * How far through one lecture a student is.
 *
 * Derived from the progress already on the outline's exercises rather than
 * aggregated from submissions on read: the course page is one query, and a
 * lecture card must not turn it into one query per lecture.
 *
 * `percent` is `null` for a lecture with no problems. A heading lecture is not
 * 0% complete, and drawing an empty bar for it would say it is.
 */
export function lectureProgress(lecture: {
  explanations?: ReadonlyArray<{ status?: string }>;
  documents?: ReadonlyArray<{ status?: string; pdf: { placement: string } }>;
  exercises: ReadonlyArray<{ status: string; submissionPolicy?: string; manualAssessment?: {includeInScore: boolean} }>;
  videos?:ReadonlyArray<{status:string;video:{includeInScore:boolean;source?:"YOUTUBE"|"UPLOAD"}}>;
  manualMaterials?:ReadonlyArray<{status:string;includeInScore:boolean}>;
}, language?: string): { total: number; solved: number; percent: number | null } {
  const reading = [
    ...(lecture.explanations ?? []),
    ...(lecture.documents ?? []).filter((item) => item.pdf.placement !== 'SUPPLEMENTARY'),
  ];
  const assessed = language === 'WEB'
    ? [...reading, ...(lecture.videos ?? []).filter((item) => item.video.source !== 'YOUTUBE'), ...(lecture.manualMaterials ?? [])]
    : [
        ...(language === 'ARDUINO' ? reading : []),
        ...lecture.exercises.filter((item) => item.submissionPolicy !== 'PRACTICE_ONLY' &&
          (item.submissionPolicy !== 'MANUAL_REVIEW' || item.manualAssessment?.includeInScore)),
        ...(lecture.videos ?? []).filter((item) => item.video.includeInScore),
        ...(lecture.manualMaterials ?? []).filter((item) => item.includeInScore),
      ];
  const total = assessed.length;
  const solved = assessed.filter(
    (exercise) => exercise.status === 'SOLVED',
  ).length;
  return {
    total,
    solved,
    percent: total === 0 ? null : Math.round((solved / total) * 100),
  };
}
