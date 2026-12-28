import type { CourseOutline } from '@cove/shared';
import { describe, expect, it } from 'vitest';
import { previewVisibility } from './visibility-plan';

function fixture() {
  return {
    course: { isVisible: true },
    modules: [{ id: 'week', title: 'week', isVisible: false, lectures: [{
      id: 'lesson', title: 'lesson', isVisible: true, materials: [
        { id: 'guide', title: 'guide', isVisible: true },
        { id: 'practice', title: 'practice', isVisible: true, programmingExercise: { referencePdfMaterialId: 'guide' } },
        { id: 'campusOnly', isVisible: true },
        { id: 'solution', isVisible: false },
      ],
    }] }],
    visibility: { master: false, activeTests: [] },
  } as unknown as CourseOutline;
}

describe('Library visibility preview', () => {
  it('counts newly accessible descendants without changing a hidden child', () => {
    const tree = fixture();
    expect(previewVisibility(tree, 'week').changed).toBe(false);
    expect(previewVisibility(tree, 'week', true).affected).toBe(5);
    expect(previewVisibility(tree, 'lesson').item?.hiddenBy).toBe('week');
    expect(tree.modules[0].lectures[0].materials[3].isVisible).toBe(false);
  });

  it('skips a matching value and keeps an invisible ancestor in effect', () => {
    expect(previewVisibility(fixture(), 'lesson', true).changed).toBe(false);
    const result = previewVisibility(fixture(), 'lesson', false);
    expect(result.changed).toBe(true);
    expect(result.affected).toBe(0);
  });

  it('finds a PDF dependency only when the practice would be visible', () => {
    const tree = fixture();
    expect(previewVisibility(tree, 'guide', false).pdfConflict).toBeUndefined();
    tree.modules[0].isVisible = true;
    expect(previewVisibility(tree, 'guide', false).pdfConflict).toEqual({ exercise: 'practice', pdf: 'guide' });
  });

  it('warns about an active exam below the changed module', () => {
    const tree = fixture();
    tree.visibility!.activeTests.push('lesson');
    expect(previewVisibility(tree, 'week', true).exam).toBe(true);
    expect(previewVisibility(tree, 'lesson', true).exam).toBe(false);
  });
});
