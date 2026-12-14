import { decodeFileBundle, encodeFileBundle, toSharedDocumentText, type LearnerProject } from '@cove/shared';
import type { BundleHost } from '@/lib/monitoring/yjs-bundle';

/** A saved bundle can predate the currently published file set. Never build
 * a different locked header from the one the learner is looking at. */
export function inspectSketch(code: string, starterCode: string, project: LearnerProject | null) {
  const starter = decodeFileBundle(toSharedDocumentText(starterCode));
  const saved = decodeFileBundle(code);
  if (!project || !starter || !saved || starter.length !== project.files.length) return null;
  const rules = new Map(project.files.map(file => [file.path, file]));
  const contents = new Map(saved.map(file => [file.path, file.content]));
  if (contents.size !== saved.length || starter.some(file => !rules.has(file.path))) return null;
  const files = starter.map(file => {
    const content = contents.get(file.path);
    return rules.get(file.path)!.readOnly || content === undefined ? file : { path: file.path, content };
  });
  return {
    matches: saved.length === files.length && files.every(file => contents.get(file.path) === file.content),
    nonempty: files.some(file => !rules.get(file.path)!.readOnly && file.content.trim()),
    updated: encodeFileBundle(files),
  };
}

/** A remote Yjs replacement deliberately bypasses Monaco's local edit event.
 * Keep Compile and Submit on the same snapshot as the visible files. */
export function trackSharedSketch(host: BundleHost, update: (code: string) => void): BundleHost {
  return {
    ...host,
    apply(code) {
      host.apply(code);
      update(code);
    },
  };
}
