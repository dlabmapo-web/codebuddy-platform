// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { CourseOutline } from '@cove/shared';
import { afterEach, expect, it, vi } from 'vitest';
import { useCourseBuilder, type CourseBuilderState } from './use-course-builder';
import { courseTreeQueryKey } from '../_lib/course-tree';
import { useRecordPageTrail } from '@/lib/page-trail';

const { getOutline, getTree, moveExercise, setVisibility } = vi.hoisted(() => ({ getOutline: vi.fn(), getTree: vi.fn(), moveExercise: vi.fn(), setVisibility: vi.fn() }));
vi.mock('@/lib/orpc', () => ({ orpc: { academyCourses: { getOutline, getTree, moveExercise, setVisibility } } }));
const navigation = vi.hoisted(() => ({ pathname: '/course' }));
vi.mock('next/navigation', () => ({ usePathname: () => navigation.pathname }));
vi.mock('@/lib/manual-api', () => ({ manualApi: {} }));
vi.mock('@/lib/video-api', () => ({ videoApi: {} }));
vi.mock('@/lib/pdf-api', () => ({ pdfApi: {} }));
vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
const roots: Array<ReturnType<typeof createRoot>> = [];
const clients: QueryClient[] = [];
afterEach(async () => {
  for (const root of roots.splice(0)) await act(() => root.unmount());
  for (const client of clients.splice(0)) client.clear();
  document.body.innerHTML = '';
  vi.clearAllMocks();
});

it('uses the server outline without a duplicate mount read and refreshes through the shared invalidation prefix', async () => {
  const initialTree = { course: { id: 'course', title: 'Before', isVisible: false }, modules: [] } as unknown as CourseOutline;
  getOutline.mockResolvedValue({ ...initialTree, course: { ...initialTree.course, title: 'After' } });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  clients.push(client);
  let state: CourseBuilderState;
  function Probe() {
    state = useCourseBuilder({ target: { academyId: 'academy', courseId: 'course' }, initialTree, canEditCurriculum: true, canEditExercises: true });
    return <span>{state.tree.course.title}</span>;
  }
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host); roots.push(root);
  await act(() => root.render(<QueryClientProvider client={client}><Probe /></QueryClientProvider>));
  expect(host.textContent).toBe('Before');
  expect(getOutline).not.toHaveBeenCalled();
  expect(getTree).not.toHaveBeenCalled();
  expect(client.getQueryData(courseTreeQueryKey('academy', 'course'))).toBeUndefined();
  await act(async () => {
    await client.invalidateQueries({ queryKey: courseTreeQueryKey('academy', 'course') });
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
  expect(getOutline).toHaveBeenCalledExactlyOnceWith({ academyId: 'academy', courseId: 'course' });
  expect(host.textContent).toBe('After');
  expect(getTree).not.toHaveBeenCalled();
});

it('applies a fresh server refresh to cached review rows without another read, and ignores replayed snapshots', async () => {
  const before = { course: { id: 'course', title: 'Course', provenance: { linked: { openConflictCount: 0 } } }, modules: [] } as unknown as CourseOutline;
  const pending = { ...before, course: { ...before.course, provenance: { linked: { openConflictCount: 1 } } } } as unknown as CourseOutline;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  clients.push(client);
  function Probe({ initialTree, token }: { initialTree: CourseOutline; token: string }) {
    const state = useCourseBuilder({ target: { academyId: 'academy', courseId: 'course' }, initialTree, serverReadToken: token, canEditCurriculum: true, canEditExercises: true });
    return <span>{state.tree.course.provenance?.linked?.openConflictCount}</span>;
  }
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host); roots.push(root);
  const firstToken = crypto.randomUUID(), refreshedToken = crypto.randomUUID();
  const render = async (tree: CourseOutline, token: string) => {
    await act(() => root.render(<QueryClientProvider client={client}><Probe initialTree={tree} token={token} /></QueryClientProvider>));
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
  };
  await render(before, firstToken);
  expect(host.textContent).toBe('0');
  await render(pending, refreshedToken);
  expect(host.textContent).toBe('1');
  await render(before, firstToken);
  expect(host.textContent).toBe('1');
  expect(getOutline).not.toHaveBeenCalled();
  expect(getTree).not.toHaveBeenCalled();
});

const movingMaterials = [
  ['Python', 'PROGRAMMING_EXERCISE', false], ['PDF', 'PDF_DOCUMENT', false],
  ['PDF + code', 'PROGRAMMING_EXERCISE', true], ['Turtle', 'TURTLE_EXERCISE', false],
  ['Written response', 'WRITTEN_RESPONSE', false], ['Multiple choice', 'MULTIPLE_CHOICE', false],
  ['Video', 'VIDEO_LESSON', false],
] as const;
for (const method of ['move', 'moveFromDrag'] as const) {
  it.each(movingMaterials)(`${method}: moves %s through the shared endpoint and supports Undo`, async (_name, type, linked) => {
    const material = { id: 'material', title: 'Keep me', type, position: 1, isVisible: true,
      programmingExercise: type === 'PROGRAMMING_EXERCISE' ? { referencePdfMaterialId: linked ? 'pdf' : null } : null };
    const source = { id: 'source', title: 'Source', position: 1, isVisible: true, materials: [material] };
    const destination = { id: 'destination', title: 'Destination', position: 1, isVisible: true, materials: [] };
    const initialTree = { course: { id: 'course', title: 'Course', isVisible: true }, modules: [
      { id: 'one', title: 'One', position: 1, isVisible: true, lectures: [source] },
      { id: 'two', title: 'Two', position: 2, isVisible: true, lectures: [destination] },
    ] } as unknown as CourseOutline;
    const moved = { ...initialTree, modules: [
      { ...initialTree.modules[0]!, lectures: [{ ...source, materials: [] }] },
      { ...initialTree.modules[1]!, lectures: [{ ...destination, materials: [material] }] },
    ] } as unknown as CourseOutline;
    moveExercise.mockResolvedValueOnce(moved).mockResolvedValueOnce(initialTree);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } }); clients.push(client);
    let state: CourseBuilderState;
    function Probe() { state = useCourseBuilder({ target: { academyId: 'academy', courseId: 'course' }, initialTree, canEditCurriculum: true, canEditExercises: true }); return null; }
    const host = document.createElement('div'); document.body.append(host); const root = createRoot(host); roots.push(root);
    await act(() => root.render(<QueryClientProvider client={client}><Probe /></QueryClientProvider>));
    await act(async () => { await state![method]('exercise', 'material', { parentId: 'destination', index: 0 }); });
    expect(moveExercise).toHaveBeenNthCalledWith(1, { academyId: 'academy', courseId: 'course', materialId: 'material', fromLectureId: 'source', toLectureId: 'destination', toIndex: 0 });
    expect(state!.tree.modules[1]!.lectures[0]!.materials[0]).toMatchObject(material);
    expect(state!.notice?.kind).toBe('moved');
    const notice = state!.notice;
    if (notice?.kind !== 'moved') throw new Error('Missing move notice');
    await act(async () => { await state!.undoMove(notice.move); });
    expect(moveExercise).toHaveBeenNthCalledWith(2, { academyId: 'academy', courseId: 'course', materialId: 'material', fromLectureId: 'destination', toLectureId: 'source', toIndex: 0 });
    expect(state!.tree).toEqual(initialTree);
    expect(state!.notice?.kind).toBe('undone');
  });
}

it('opens modules with lectures closed and preserves a manual collapse when rows are added', async () => {
  const lecture = (id: string) => ({ id, title: id, position: 1, isVisible: true, materials: [] });
  const initialTree = { course: { id: 'course', title: 'Course', isVisible: true }, modules: [
    { id: 'one', title: 'One', position: 1, isVisible: true, lectures: [lecture('first')] },
  ] } as unknown as CourseOutline;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } }); clients.push(client);
  let state: CourseBuilderState;
  function Probe() { state = useCourseBuilder({ target: { academyId: 'academy', courseId: 'course' }, initialTree, canEditCurriculum: true, canEditExercises: true }); return null; }
  const host = document.createElement('div'); document.body.append(host); const root = createRoot(host); roots.push(root);
  await act(() => root.render(<QueryClientProvider client={client}><Probe /></QueryClientProvider>));
  expect(state!.isCollapsed('one')).toBe(false);
  expect(state!.isCollapsed('first')).toBe(true);
  await act(() => state!.toggleCollapsed('one'));
  getOutline.mockResolvedValue({ ...initialTree, modules: [...initialTree.modules,
    { id: 'two', title: 'Two', position: 2, isVisible: true, lectures: [lecture('second')] }] });
  await act(async () => { await state!.refresh(); await new Promise((resolve) => setTimeout(resolve, 20)); });
  expect(state!.tree.modules).toHaveLength(2);
  expect(['one', 'first', 'two', 'second'].map((id) => state!.isCollapsed(id))).toEqual([true, true, false, false]);
  await act(() => state!.toggleCollapsed('one'));
  expect(state!.isCollapsed('one')).toBe(false);
  expect(state!.isCollapsed('first')).toBe(true);
  await act(() => state!.expand('first'));
  expect(state!.isCollapsed('first')).toBe(false);
});

it('reopens the lecture just worked in, and only when coming straight from it', async () => {
  const initialTree = { course: { id: 'course', title: 'Course', isVisible: true }, modules: [
    { id: 'one', title: 'One', position: 1, isVisible: true, lectures: [{ id: 'first', title: 'First', position: 1, isVisible: true, materials: [{ id: 'problem' }] }] },
    { id: 'two', title: 'Two', position: 2, isVisible: true, lectures: [{ id: 'second', title: 'Second', position: 1, isVisible: true, materials: [] }] },
  ] } as unknown as CourseOutline;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } }); clients.push(client);
  let state: CourseBuilderState;
  function Course() { state = useCourseBuilder({ target: { academyId: 'academy', courseId: 'course' }, initialTree, canEditCurriculum: true, canEditExercises: true }); return null; }
  function App() { useRecordPageTrail(); return navigation.pathname === '/course' ? <Course /> : null; }
  const root = createRoot(document.body.appendChild(document.createElement('div'))); roots.push(root);
  const visit = async (pathname: string) => {
    navigation.pathname = pathname;
    await act(() => root.render(<QueryClientProvider client={client}><App /></QueryClientProvider>));
  };
  const open = () => ['one', 'first', 'two', 'second'].filter((id) => !state.isCollapsed(id));

  await visit('/learn/exercises/problem');
  await visit('/course');
  expect(open()).toEqual(['one', 'first', 'two']);
  expect(state!.revealId).toBe('problem');

  await visit('/lectures/second/exercises/new');
  await visit('/course');
  expect(open()).toEqual(['one', 'two', 'second']);

  await visit('/lectures/second/exercises/new');
  await visit('/courses');
  await visit('/course');
  expect(open()).toEqual(['one', 'two']);
  expect(state!.revealId).toBeNull();
  navigation.pathname = '/course';
});

it('refreshes the visibility version after toggling the entire course', async () => {
  const initialTree = {
    course: { id: 'course', isVisible: false }, modules: [], visibility: { version: 'old', rows: {} },
  } as unknown as CourseOutline;
  const course = { ...initialTree.course, isVisible: true };
  setVisibility.mockResolvedValue(course);
  getOutline.mockResolvedValue({ ...initialTree, course, visibility: { version: 'current', rows: {} } });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  clients.push(client);
  let state: CourseBuilderState;
  function Probe() {
    state = useCourseBuilder({ target: { academyId: 'academy', courseId: 'course' }, initialTree, canEditCurriculum: true, canEditExercises: true });
    return <span>{state.tree.visibility?.version}</span>;
  }
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  roots.push(root);
  await act(() => root.render(<QueryClientProvider client={client}><Probe /></QueryClientProvider>));
  await act(async () => {
    state.setCourseVisible(true);
    await vi.waitFor(() => expect(getOutline).toHaveBeenCalledTimes(1));
  });
  expect(host.textContent).toBe('current');
});
