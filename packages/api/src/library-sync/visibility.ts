import type { SyncNode } from "./catalog.js";

// Old masters used their row flags for internal authoring, never for adoption.
export function adoptionDefault(type: string | null, shortAnswer: boolean) {
  return type !== "VIDEO_LESSON" && type !== "MULTIPLE_CHOICE" &&
    !(type === "WRITTEN_RESPONSE" && shortAnswer);
}

export function draftDefault(node: SyncNode) {
  if (node.kind === "COURSE") return null;
  return node.libraryDefaultVisible ?? adoptionDefault(node.materialType,
    (node.units["sa.rule"] as { present?: boolean } | null)?.present === true);
}

export function resolveVisibility(mode: string | null | undefined, published: boolean | null | undefined, local: boolean) {
  if (mode === "ALWAYS_HIDDEN") return false;
  if (mode === "ALWAYS_VISIBLE") return true;
  return mode === "FOLLOW_LIBRARY" ? published ?? local : local;
}

export function displayPath(nodes: Map<string, SyncNode>, key: string) {
  const parts: string[] = [];
  for (let n = nodes.get(key); n && n.kind !== "COURSE"; n = nodes.get(n.parentKey!))
    parts.unshift(String(n.units[n.kind.toLowerCase() + ".title"]));
  return parts.join(" › ");
}
