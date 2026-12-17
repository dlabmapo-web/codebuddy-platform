// @vitest-environment happy-dom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Classroom } from '@cove/shared';
import { ClassroomLessonFooter, ClassroomProvider, useClassroomNavigationGuard, type ClassroomLabels } from './classroom-context';
import { ClassroomOutlineProvider } from './classroom-outline-state';

const push = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));
vi.mock('@/i18n', () => ({ useLayoutTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('@/components/programming-review/use-review-translation', () => ({ useReviewTranslation: () => (key: string) => key }));
vi.mock('@/components/student-history/monitor-history', () => ({
  MonitorHistoryHost: ({ children }: { children: React.ReactNode }) => children,
  MonitoringLiveContent: ({ children }: { children: React.ReactNode }) => children,
  MonitoringTutorOutlet: () => null,
}));
vi.mock('./class-live-provider', () => ({ useClassLive: () => null }));
vi.mock('@/components/monitoring/help-queue', () => ({ LiveHelpQueue: () => null }));
vi.mock('@/components/monitoring/student-switcher', () => ({ StudentSwitcher: () => null }));
vi.mock('@/app/(studio)/academy/[academySlug]/teach/classes/[classId]/students/[membershipId]/live/_components/live-header', () => ({ LiveHeader: () => null }));
vi.stubGlobal('React', React);
vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);

const labels: ClassroomLabels = {
  teaching: 'Teaching', notice: 'Private', lessons: 'Lessons', exit: 'Back', fullscreen: 'Fullscreen',
  previous: 'Previous', next: 'Next', empty: 'Empty', saveFailed: 'Save failed', closeOutline: 'Close',
};
const weeks = [['one'], ['two'], ['three'], ['baseball', 'books']].map((ids, index) => ({
  id: `week-${index + 1}`, title: `Week ${index + 1}`,
  materials: ids.map(id => ({ id, title: id, type: 'PROGRAMMING_EXERCISE' as const })),
}));
const course = { id: 'python', title: 'Python', modules: [{ id: 'basics', title: 'Basics', lectures: weeks }] };
const classroom: Classroom = { class: { id: 'class', name: 'Class' }, courses: [course] };
let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(async () => {
  await act(() => root.unmount());
  host.remove();
  push.mockClear();
});

async function renderLesson(id: string, data = classroom, children: React.ReactNode = <ClassroomLessonFooter />) {
  await act(() => root.render(
    <ClassroomOutlineProvider key={data.class.id}>
      <ClassroomProvider key={id} academyId="academy" academySlug="academy" classroom={data} materialId={id} labels={labels}>
        {children}
      </ClassroomProvider>
    </ClassroomOutlineProvider>,
  ));
}
const button = (title: string) => Array.from(host.querySelectorAll('button')).find(node => node.textContent === title)!;
const row = (id: string) => host.querySelector<HTMLButtonElement>(`[data-classroom-material="${id}"]`);
const click = async (node: HTMLButtonElement) => act(async () => node.click());
const current = () => Array.from(host.querySelectorAll('[aria-current="page"]'), node => node.getAttribute('data-classroom-material'));

it('keeps Weeks 1–3 closed across two material remounts in Week 4', async () => {
  await renderLesson('three');
  for (const week of weeks.slice(0, 3)) await click(button(week.title));
  for (const id of ['baseball', 'books']) {
    await click(row(id)!);
    expect(push).toHaveBeenLastCalledWith(`/academy/academy/teach/classes/class/classroom/${id}`);
    await renderLesson(id);
    for (const week of weeks.slice(0, 3)) {
      expect(button(week.title).getAttribute('aria-expanded')).toBe('false');
      expect(row(week.materials[0]!.id)).toBeNull();
    }
    expect(button('Week 4').getAttribute('aria-expanded')).toBe('true');
    expect(current()).toEqual([id]);
  }
});

it('keeps a closed destination hidden through footer navigation until explicitly reopened', async () => {
  await renderLesson('baseball');
  await click(button('Week 3'));
  await click(button('Previous'));
  expect(push).toHaveBeenCalledWith('/academy/academy/teach/classes/class/classroom/three');
  await renderLesson('three');
  expect(row('three')).toBeNull();
  expect(current()).toEqual([]);
  await click(button('Week 3'));
  expect(current()).toEqual(['three']);
});

it('keeps the current lesson and closed weeks while navigation is pending or cancelled', async () => {
  let finish!: (proceed: boolean) => void;
  const decision = new Promise<boolean>(resolve => { finish = resolve; });
  function Workspace() {
    useClassroomNavigationGuard(() => decision);
    return null;
  }
  await renderLesson('baseball', classroom, <Workspace />);
  await click(button('Week 1'));
  await click(row('books')!);
  expect(row('books')!.disabled).toBe(true);
  expect(row('one')).toBeNull();
  await act(async () => finish(false));
  expect(push).not.toHaveBeenCalled();
  expect(row('books')!.disabled).toBe(false);
  expect(current()).toEqual(['baseball']);
  expect(row('one')).toBeNull();
});

it('keeps the current lesson and closed weeks when a save fails', async () => {
  function Workspace() {
    useClassroomNavigationGuard(async () => { throw new Error('offline'); });
    return null;
  }
  await renderLesson('baseball', classroom, <Workspace />);
  await click(button('Week 1'));
  await click(row('books')!);
  expect(host.querySelector('[role="alert"]')?.textContent).toBe('Save failed');
  expect(push).not.toHaveBeenCalled();
  expect(current()).toEqual(['baseball']);
  expect(row('one')).toBeNull();
});

it('tracks folders by course, kind and ID across reordering and resets for another class', async () => {
  await renderLesson('baseball');
  await click(button('Week 1'));
  await click(button('Basics'));
  await click(button('Basics'));
  expect(row('one')).toBeNull();

  const reordered = { ...course, modules: [{ id: 'week-1', title: 'Basics', lectures: [...weeks].reverse() }] };
  const other = { id: 'ruby', title: 'Ruby', modules: [{
    id: 'basics', title: 'Basics', lectures: [{ id: 'week-1', title: 'Week 1', materials: [
      { id: 'ruby-one', title: 'One', type: 'EXPLANATION' as const },
    ] }],
  }] };
  await renderLesson('baseball', { ...classroom, courses: [other, reordered] });
  expect(row('ruby-one')).not.toBeNull();
  expect(row('one')).toBeNull();
  expect(current()).toEqual(['baseball']);

  await renderLesson('baseball', { ...classroom, class: { id: 'other', name: 'Other class' } });
  expect(row('one')).not.toBeNull();
});
