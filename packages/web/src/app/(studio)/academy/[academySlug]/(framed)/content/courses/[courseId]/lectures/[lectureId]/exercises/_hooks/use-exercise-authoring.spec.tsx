// @vitest-environment happy-dom
import type { ExerciseAuthoringContext } from '@cove/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { useExerciseAuthoring, type ExerciseAuthoring } from './use-exercise-authoring';

vi.mock('@/lib/orpc', () => ({ orpc: {} }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock('@/components/studio/content-base-path-provider', () => ({
  useContentSurface: () => 'academy',
  useContentBasePath: () => ({ course: () => '/course' }),
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);

let form: ExerciseAuthoring;
const publish = (next: ExerciseAuthoring) => { form = next; };
let root: ReturnType<typeof createRoot>;
const context = {
  course: { id: 'c', title: 'Course', language: 'PYTHON' },
  module: { id: 'm', title: 'Module' },
  lecture: { id: 'l', title: 'Lecture' },
  material: null,
} as unknown as ExerciseAuthoringContext;

function Form({ arduinoPdf = false }: { arduinoPdf?: boolean }) {
  const authoring = useExerciseAuthoring({
    target: { academyId: 'a', courseId: 'c', lectureId: 'l' },
    initialContext: arduinoPdf ? { ...context, course: { ...context.course, language: 'ARDUINO' } } : context,
    initialSolutions: [], canEdit: true, requireReferencePdf: arduinoPdf,
  });
  useEffect(() => publish(authoring));
  return null;
}

beforeEach(async () => {
  root = createRoot(document.createElement('div'));
  await act(() => root.render(<QueryClientProvider client={new QueryClient()}><Form /></QueryClientProvider>));
});
afterEach(() => act(() => root.unmount()));

it('requires a linked PDF for the Arduino practice entry even if a statement is present', async () => {
  await act(() => root.render(<QueryClientProvider client={new QueryClient()}><Form key="arduino" arduinoPdf /></QueryClientProvider>));
  expect(form.draft).toMatchObject({ language: 'ARDUINO', submissionPolicy: 'PRACTICE_ONLY', testCases: [],
    sourceProject: { sources: ['sketch.ino'] } });
  await act(() => form.update('title', 'Blink'));
  await act(() => form.update('description', 'Try Blink'));
  expect(form.saveReady).toBe(false);
  await act(() => form.update('description', ''));
  await act(() => form.update('referencePdfMaterialId', '10000000-0000-4000-8000-000000000001'));
  expect(form.saveReady).toBe(true);
  await act(() => form.update('referencePdfMaterialId', null));
  expect(form.saveReady).toBe(false);
});

it('is not touched by the empty paragraph the editor reports when it mounts', async () => {
  await act(() => form.update('description', '<p></p>'));
  expect(form.errorFor('description')).toBeNull();
  expect(form.dirty).toBe(false);
});

it('shows the error once a typed description is cleared', async () => {
  await act(() => form.update('description', '<p>Print a line.</p>'));
  expect(form.errorFor('description')).toBeNull();
  await act(() => form.update('description', '<p></p>'));
  expect(form.errorFor('description')).toBe('exercise.error.description');
});
