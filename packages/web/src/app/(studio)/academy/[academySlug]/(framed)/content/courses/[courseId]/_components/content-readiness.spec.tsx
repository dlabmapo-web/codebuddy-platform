// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';

import type { CourseBuilderState } from '../_hooks/use-course-builder';
import { ContentReadinessNotice } from './content-readiness';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('@/components/studio/content-base-path-provider', () => ({ useContentSurface: () => 'academy' }));
vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);

let unmount: (() => void) | undefined;
afterEach(() => { act(() => unmount?.()); document.body.innerHTML = ''; });

function render(content: { exercises: number; visibleExercises: number }, editable = true) {
  const showAllContent = vi.fn();
  const builder = { editable, showAllContent, setContentVisiblePending: false,
    tree: { course: { isVisible: true, content }, modules: [] } } as unknown as CourseBuilderState;
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host); unmount = () => root.unmount();
  act(() => root.render(<ContentReadinessNotice builder={builder} />));
  return { host, showAllContent };
}

it('offers to show everything when students can see the course but nothing in it', () => {
  const { host, showAllContent } = render({ exercises: 3, visibleExercises: 0 });
  expect(host.textContent).toContain('builder.not_teachable_title');
  act(() => host.querySelector('button')!.click());
  expect(showAllContent).toHaveBeenCalledOnce();
});

it('offers nothing to press without content to show or permission to show it', () => {
  expect(render({ exercises: 0, visibleExercises: 0 }).host.querySelector('button')).toBeNull();
  act(() => unmount?.());
  expect(render({ exercises: 3, visibleExercises: 0 }, false).host.querySelector('button')).toBeNull();
});

it('says nothing once one problem is visible', () => {
  expect(render({ exercises: 3, visibleExercises: 1 }).host.textContent).toBe('');
});
