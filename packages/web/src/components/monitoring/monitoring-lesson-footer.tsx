'use client';

import type { workspaceMaterialSequence } from '@cove/shared';
import { LessonFooter } from '@/components/workspace/lesson-chrome';

export function MonitoringLessonFooter({ materials, materialId, onSelect, disabled }: {
  materials: ReturnType<typeof workspaceMaterialSequence>;
  materialId: string | null;
  onSelect: (materialId: string) => void;
  disabled?: boolean;
}) {
  const index = materials.findIndex((item) => item.materialId === materialId);
  if (index < 0) return null;
  const previous = materials[index - 1];
  const next = materials[index + 1];
  return <LessonFooter previous={previous ? { onClick: () => onSelect(previous.materialId) } : null}
    next={next ? { onClick: () => onSelect(next.materialId) } : null}
    index={index + 1} total={materials.length} disabled={disabled} />;
}
