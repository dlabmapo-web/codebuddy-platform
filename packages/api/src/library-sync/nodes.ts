import { adoptionDefault } from "./visibility.js";
import { unitHash, type CanonicalValue } from "./canonical.js";
import { isOrderUnit, type SyncNode } from "./catalog.js";
import type { OursNodeView, ReleaseNodeView } from "./merge/plan.js";

/** A node's unit hashes. */
export function hashUnits(
  units: Record<string, CanonicalValue>,
): Record<string, string> {
  const hashes: Record<string, string> = {};
  for (const [unitKey, value] of Object.entries(units))
    hashes[unitKey] = unitHash(unitKey, value);
  return hashes;
}

export function releaseView(node: SyncNode): ReleaseNodeView {
  return {
    key: node.key,
    kind: node.kind,
    materialType: node.materialType,
    parentKey: node.parentKey,
    ordinal: node.ordinal,
    unitHashes: hashUnits(node.units),
  };
}

export function oursView(
  node: SyncNode,
  linkState: OursNodeView["linkState"],
): OursNodeView {
  const orders: Record<string, string[]> = {};
  for (const [unitKey, value] of Object.entries(node.units))
    if (isOrderUnit(unitKey) && Array.isArray(value))
      orders[unitKey] = value as string[];
  return {
    ...releaseView(node),
    localId: node.localId,
    isVisible: node.isVisible,
    linkState,
    directTrash: node.directTrash,
    orders,
  };
}

const noRule = unitHash("sa.rule", { present: false });

function hasShortAnswer(hashes: unknown) {
  const rule = (hashes as Record<string, string> | null)?.["sa.rule"];
  return !!rule && rule !== noRule;
}

/** Release node rows as stored, back into views. */
export function storedReleaseView(row: {
  defaultVisible?: boolean | null;
  nodeKey: string;
  kind: string;
  materialType: string | null;
  parentKey: string | null;
  ordinal: number;
  unitHashes: unknown;
}): ReleaseNodeView {
  return {
    defaultVisible: row.kind === "COURSE" ? null : row.defaultVisible ??
      adoptionDefault(row.materialType, hasShortAnswer(row.unitHashes)),
    key: row.nodeKey,
    kind: row.kind as ReleaseNodeView["kind"],
    materialType: row.materialType,
    parentKey: row.parentKey,
    ordinal: row.ordinal,
    unitHashes: (row.unitHashes ?? {}) as Record<string, string>,
  };
}
