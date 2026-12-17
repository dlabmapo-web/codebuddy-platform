'use client';

import { createContext, useContext, useEffect, useState, type Dispatch, type ReactNode, type SetStateAction } from 'react';

type Folders = { key: string; expanded: ReadonlySet<string> };
type FolderState = [Folders | null, Dispatch<SetStateAction<Folders | null>>];
const LearnFolders = createContext<{ scope: string; state: FolderState } | null>(null);

// The Learn layout stays mounted as a student moves between PDFs, exercises
// and other readers. Live teacher panels outside Learn retain their own state.
export function LearnOutlineProvider({ children, scope }: { children: ReactNode; scope: string }) {
  const state = useState<Folders | null>(null);
  return <LearnFolders value={{ scope, state }}>{children}</LearnFolders>;
}

export function useOutlineFolders(courseId: string | undefined, branch?: { moduleId: string; lectureId: string }) {
  const local = useState<Folders | null>(null);
  const shared = useContext(LearnFolders);
  const [folders, setFolders] = shared?.state ?? local;
  const key = courseId && `${shared?.scope ?? 'local'}:${courseId}`;
  const expanded = folders?.key === key ? folders?.expanded : undefined;

  // Seed once, after the outline loads. A progress refresh or a followed
  // student moving to another lecture must not change the reader's choices.
  useEffect(() => {
    if (!key || expanded) return;
    setFolders({ key, expanded: new Set(branch ? [branch.moduleId, branch.lectureId] : []) });
  }, [key, expanded, branch, setFolders]);

  function toggle(id: string) {
    if (!key) return;
    setFolders(previous => {
      if (previous?.key !== key) return previous;
      const next = new Set(previous.expanded);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return { key, expanded: next };
    });
  }

  return { expanded: expanded ?? new Set<string>(), toggle };
}
