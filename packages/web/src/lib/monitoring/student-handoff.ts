import { minimalEdit } from './yjs-bundle';

/**
 * Reconcile the first bind of a duplicate tab. Only the student's change
 * relative to its own last saved text may be applied to the shared document.
 * Overlapping, independently edited regions need conflict recovery instead.
 * Once bound, ordinary Yjs updates handle all further concurrent edits.
 */
export function studentHandoff(base: string, local: string, live: string) {
  if (local === live || local === base) return { kind: 'text' } as const;
  const edit = minimalEdit(base, local);
  const remote = minimalEdit(base, live);
  if (!edit || !remote) return { kind: 'model' } as const;
  if (edit.at + edit.remove <= remote.at && edit.at !== remote.at) {
    return { kind: 'merge', edit } as const;
  }
  if (remote.at + remote.remove <= edit.at && edit.at !== remote.at) {
    return {
      kind: 'merge',
      edit: { ...edit, at: edit.at + remote.insert.length - remote.remove },
    } as const;
  }
  return { kind: 'conflict' } as const;
}
