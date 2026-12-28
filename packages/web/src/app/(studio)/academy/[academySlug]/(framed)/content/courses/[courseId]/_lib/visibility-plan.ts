import type { CourseOutline } from '@cove/shared';

// Only the selected row changes its own setting. Student access depends on
// the resulting path, including every ancestor and any referenced PDF.
export function previewVisibility(tree: CourseOutline, id: string, isVisible?: boolean) {
  const settings = tree.visibility!;
  const active = new Set(settings.activeTests);
  const courseVisible = settings.master || tree.course.isVisible;
  const rows = tree.modules.flatMap(m => [
    { row: m, parents: [] },
    ...m.lectures.flatMap(l => [
      { row: l, parents: [m] },
      ...l.materials.map(row => ({ row, parents: [m, l] })),
    ]),
  ]);
  const next = (row: { id: string; isVisible: boolean }) => row.id === id ? isVisible ?? row.isVisible : row.isVisible;
  const items = rows.map(({ row, parents }) => {
    const before = row.isVisible && parents.every(p => p.isVisible);
    const after = next(row) && parents.every(next);
    return {
      id: row.id, title: row.title, before, after, ownAfter: next(row),
      hiddenBy: parents.find(p => !next(p))?.title,
      pdf: 'programmingExercise' in row ? row.programmingExercise?.referencePdfMaterialId : null,
      exam: (active.has(row.id) && before !== after) ||
        (next(row) !== row.isVisible && parents.some(p => active.has(p.id))),
    };
  });
  const item = items.find(i => i.id === id);
  const visible = new Set(items.filter(i => i.after).map(i => i.id));
  const conflict = items.find(i => i.pdf && i.after && !visible.has(i.pdf));
  return {
    item,
    changed: rows.some(({ row }) => row.id === id && row.isVisible !== next(row)),
    affected: courseVisible ? items.filter(i => i.before !== i.after).length : 0,
    exam: items.some(i => i.exam),
    pdfConflict: conflict && { exercise: conflict.title, pdf: items.find(i => i.id === conflict.pdf)?.title ?? 'PDF' },
  };
}
