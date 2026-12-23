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

function Form() {
  const authoring = useExerciseAuthoring({
    target: { academyId: 'a', courseId: 'c', lectureId: 'l' },
    initialContext: context, initialSolutions: [], canEdit: true,
  });
  useEffect(() => publish(authoring));
  return null;
}

beforeEach(async () => {
  root = createRoot(document.createElement('div'));
  await act(() => root.render(<QueryClientProvider client={new QueryClient()}><Form /></QueryClientProvider>));
});
afterEach(() => act(() => root.unmount()));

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
