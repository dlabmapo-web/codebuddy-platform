import type { OursNodeView, Plan } from "./merge/plan.js";
import type { ProjectedLink, TrashPlacement } from "./projection.js";

function lessonRows(nodes: Iterable<OursNodeView>) {
  const byLesson = new Map<string, OursNodeView[]>();
  for (const node of nodes) {
    if (node.kind !== "MATERIAL" || !node.parentKey) continue;
    const siblings = byLesson.get(node.parentKey) ?? [];
    siblings.push(node);
    byLesson.set(node.parentKey, siblings);
  }
  for (const rows of byLesson.values()) rows.sort((a, b) => a.ordinal - b.ordinal);
  return byLesson;
}

/** Save the active positions before the archive. Later outline reorders park
 * Trash after the active rows, so the physical position is not a restore cue. */
export function captureArchivePlacement(plan: Plan, ours: ReadonlyMap<string, OursNodeView>) {
  const placements = new Map<string, TrashPlacement>();
  if (!plan.archives.length) return placements;
  const archiving = new Set(plan.archives);
  for (const siblings of lessonRows(ours.values()).values()) {
    const active = siblings.filter((node) => !node.directTrash && node.linkState !== "ARCHIVED");
    let nextMaterialId: string | null = null;
    for (let index = active.length - 1; index >= 0; index--) {
      const node = active[index]!;
      if (archiving.has(node.key)) placements.set(node.key, {
        previousPosition: index + 1,
        previousMaterialId: null,
        nextMaterialId,
      });
      else nextMaterialId = node.localId;
    }
    let previousMaterialId: string | null = null;
    for (const node of active) {
      const placement = placements.get(node.key);
      if (placement) placement.previousMaterialId = previousMaterialId;
      else previousMaterialId = node.localId;
    }
  }
  return placements;
}

/** Recover the original slot without undoing a later make-active-items-only
 * reorder. A real upstream move is still governed by normal merge placement. */
export function placeTrashRestores(
  plan: Plan,
  ours: ReadonlyMap<string, OursNodeView>,
  links: ReadonlyMap<string, ProjectedLink>,
) {
  if (!plan.restores.length) return;
  const byLesson = new Map<string, Array<TrashPlacement & { key: string }>>();
  for (const key of plan.restores) {
    const node = ours.get(key);
    if (!node?.parentKey || node.kind !== "MATERIAL" || plan.parents.has(key)) continue;
    const placement = node.directTrash ?? links.get(key)?.meta?.trashPlacement;
    if (!placement?.previousPosition) continue;
    const entries = byLesson.get(node.parentKey) ?? [];
    entries.push({
      key,
      previousPosition: placement.previousPosition,
      previousMaterialId: placement.previousMaterialId ?? null,
      nextMaterialId: placement.nextMaterialId ?? null,
    });
    byLesson.set(node.parentKey, entries);
  }
  if (!byLesson.size) return;

  const byLocalId = new Map([...ours.values()].map((node) => [node.localId, node.key]));
  const rows = lessonRows(ours.values());
  const restored = new Set(plan.restores);
  const archived = new Set(plan.archives);
  const inTrash = (key: string) => archived.has(key) || (!restored.has(key) &&
    (!!ours.get(key)?.directTrash || ours.get(key)?.linkState === "ARCHIVED"));
  const anchorKey = (localId: string | null) => localId ? byLocalId.get(localId) ?? "" : "";
  for (const [lesson, toPlace] of byLesson) {
    const existing = plan.orders.get(lesson) ?? rows.get(lesson)!.map((node) => node.key);
    const placing = new Set(toPlace.map((row) => row.key));
    const active = existing.filter((key) => !placing.has(key) && !inTrash(key));
    const inactive = existing.filter(inTrash);
    const insertedAfter = new Map<string, string>();
    for (const row of toPlace.sort((a, b) => a.previousPosition - b.previousPosition || a.key.localeCompare(b.key))) {
      const previous = anchorKey(row.previousMaterialId);
      const next = anchorKey(row.nextMaterialId);
      const after = active.indexOf(insertedAfter.get(previous) ?? previous);
      const before = active.indexOf(next);
      const position = after >= 0 ? after + 1 : before >= 0 ? before : Math.min(row.previousPosition - 1, active.length);
      active.splice(position, 0, row.key);
      if (after >= 0) insertedAfter.set(previous, row.key);
    }
    const revised = [...active, ...inactive];
    if (revised.some((key, index) => key !== existing[index])) plan.orders.set(lesson, revised);
  }
}
