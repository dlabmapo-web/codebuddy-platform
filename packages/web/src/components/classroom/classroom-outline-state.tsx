'use client';

import { createContext, useContext, useState, type ReactNode } from 'react';

type Folder = (courseId: string, kind: 'module' | 'lecture', id: string) => {
  open: boolean;
  toggle: () => void;
};
const ClassroomFolders = createContext<Folder | null>(null);

/** The class layout survives lesson changes. A fresh class or tab starts fully expanded. */
export function ClassroomOutlineProvider({ children }: { children: ReactNode }) {
  const [closed, setClosed] = useState<Set<string>>(() => new Set());

  const folder: Folder = (courseId, kind, id) => {
    const key = `${courseId}:${kind}:${id}`;
    return {
      open: !closed.has(key),
      toggle: () => setClosed(previous => {
        const next = new Set(previous);
        if (next.has(key)) next.delete(key);
        else next.add(key);
        return next;
      }),
    };
  };

  return <ClassroomFolders value={folder}>{children}</ClassroomFolders>;
}

export function useClassroomFolders() {
  const folder = useContext(ClassroomFolders);
  if (!folder) throw new Error('ClassroomOutline requires ClassroomOutlineProvider');
  return folder;
}
