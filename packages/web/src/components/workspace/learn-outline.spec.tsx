// @vitest-environment happy-dom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { LearnOutlineProvider, useOutlineFolders } from './learn-outline';

const host = document.createElement('div');
const root = createRoot(host);
vi.stubGlobal('React', React);
vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
afterEach(async () => { await act(() => root.unmount()); vi.unstubAllGlobals(); });

function Reader({ course }: { course?: string }) {
  const { expanded, toggle } = useOutlineFolders(course, { moduleId: 'm', lectureId: 'first' });
  return <>{['m', 'first', 'other'].map(id =>
    <button key={id} aria-expanded={expanded.has(id)} onClick={() => toggle(id)}>{id}</button>)}</>;
}

it('keeps choices across reader remounts and loading, isolated by course, class and tab', async () => {
  const show = async (page: string, course?: string, scope = 'class-1') => act(() => root.render(
    <>
      <LearnOutlineProvider scope={scope}><Reader key={page} course={course} /></LearnOutlineProvider>
      <LearnOutlineProvider scope="class-1"><Reader course="c" /></LearnOutlineProvider>
    </>,
  ));
  const state = () => Array.from(host.querySelectorAll('button'), b => b.getAttribute('aria-expanded') === 'true');
  await show('pdf', 'c');
  const buttons = host.querySelectorAll('button');
  await act(() => { buttons[1].click(); buttons[2].click(); });
  await show('exercise');
  await show('exercise', 'c');
  expect(state()).toEqual([true, false, true, true, true, false]);
  await show('exercise', 'different-course');
  expect(state()).toEqual([true, true, false, true, true, false]);
  await act(() => host.querySelector('button')!.click());
  expect(state()[0]).toBe(false);
  await show('quiz', 'different-course', 'class-2');
  expect(state()[0]).toBe(true);
});
