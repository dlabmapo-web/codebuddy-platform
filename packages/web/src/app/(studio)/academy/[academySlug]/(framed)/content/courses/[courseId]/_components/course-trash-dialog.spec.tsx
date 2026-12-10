// @vitest-environment happy-dom
import type { CourseTrashDetail, CourseTrashItem } from '@cove/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({ listTrash: vi.fn(), getTrashMaterial: vi.fn(), restoreTrash: vi.fn() }));

vi.mock('@/lib/orpc', () => ({ orpc: { academyCourses: api } }));
vi.mock('@/i18n', () => ({ useLocale: () => 'en' }));
vi.mock('@/i18n/client/use-error-text', () => ({
  useErrorText: () => (error: Error) => error.message,
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, args?: Record<string, string | number>) =>
      args ? `${key} ${Object.values(args).join(' ')}` : key,
  }),
}));

import { CourseTrashDialog } from './course-trash-dialog';
import { MoveToTrashDialog } from './move-to-trash-dialog';

const target = { academyId: 'mapo', courseId: 'python-track' };
const problem: CourseTrashItem = {
  materialId: 'print-id',
  title: 'print() practice',
  moduleTitle: 'Basics',
  lectureTitle: 'CH01',
  type: 'PROGRAMMING_EXERCISE',
  origin: 'ADMIN',
  deletedAt: '2026-12-10T00:00:00.000Z',
  blockedReason: null,
};
const blocked: CourseTrashItem = {
  ...problem,
  materialId: 'loops-id',
  title: 'Loops practice',
  origin: 'DIRECT',
  blockedReason: 'PARENT_ARCHIVED',
};
const cursor = { materialId: problem.materialId, deletedAt: problem.deletedAt };
const preview: CourseTrashDetail = {
  materialId: problem.materialId,
  title: problem.title,
  type: problem.type,
  bodyHtml: '<p>Print the number given in the input.</p><script>Untrusted content</script><img src="https://external.invalid/tracking"><a href="https://external.invalid/link">Saved reference</a>',
  sideBodyHtml: null,
  starterCode: 'print("<tag>")',
  language: 'PYTHON',
  samples: [{ input: '2', expectedOutput: '2' }],
  questionHtml: null,
  choicesHtml: [],
  attachment: null,
};
let host: HTMLDivElement;
let root: Root;
let client: QueryClient;

async function settle() {
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 25)); });
}

async function render(element: ReactNode) {
  await act(async () => {
    root.render(<QueryClientProvider client={client}>{element}</QueryClientProvider>);
  });
}

function button(label: string) {
  const match = [...document.body.querySelectorAll('button')].find(
    (node) => (node.getAttribute('aria-label') ?? node.textContent?.trim()) === label,
  );
  if (!match) throw new Error(`Missing button ${label}`);
  return match;
}

async function click(label: string) {
  await act(async () => button(label).click());
  await settle();
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.resetAllMocks();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
});

afterEach(async () => {
  await act(async () => root.unmount());
  client.clear();
  host.remove();
  vi.unstubAllGlobals();
});

it('loads only the opened course, pages inside the modal, and keeps blocked rows visible', async () => {
  api.listTrash.mockResolvedValueOnce({ items: [problem], nextCursor: cursor })
    .mockResolvedValueOnce({ items: [blocked], nextCursor: null });
  await render(<CourseTrashDialog courseTitle="Python Track" target={target} refreshOutline={vi.fn()} />);
  expect(api.listTrash).not.toHaveBeenCalled();
  await click('label');

  const dialog = document.querySelector('[role="dialog"]');
  expect(dialog?.textContent).toContain('title Python Track');
  expect(dialog?.textContent).toContain('origin_admin');
  expect(dialog?.textContent).toContain('Basics');
  expect(dialog?.textContent).toContain('CH01');
  expect(api.listTrash).toHaveBeenNthCalledWith(1, target, expect.objectContaining({ signal: expect.any(AbortSignal) }));

  await click('more');
  expect(api.listTrash).toHaveBeenNthCalledWith(2, { ...target, cursor }, expect.anything());
  expect(dialog?.textContent).toContain('origin_direct');
  expect(dialog?.textContent).toContain('blocked.PARENT_ARCHIVED');
  expect(button('restore_item Loops practice').disabled).toBe(true);

  await click('done');
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(document.activeElement).toBe(button('label'));
});

it('restores one or the whole course, updates the outline and announces what stays in Trash', async () => {
  api.listTrash.mockResolvedValueOnce({ items: [problem, blocked], nextCursor: cursor })
    .mockResolvedValueOnce({ items: [blocked], nextCursor: cursor })
    .mockResolvedValueOnce({ items: [blocked], nextCursor: null });
  api.restoreTrash.mockResolvedValueOnce({ restoredCount: 1, blockedCount: 0 })
    .mockResolvedValueOnce({ restoredCount: 1, blockedCount: 1 });
  const refresh = vi.fn().mockResolvedValue(undefined);
  await render(<CourseTrashDialog courseTitle="Python Track" target={target} refreshOutline={refresh} />);
  await click('label');
  await click('restore_item print() practice');
  expect(api.restoreTrash).toHaveBeenNthCalledWith(1, { ...target, materialId: problem.materialId });
  expect(document.body.textContent).not.toContain('print() practice');
  expect(document.body.textContent).toContain('restored 1');
  expect(refresh).toHaveBeenCalledTimes(1);

  await click('restore_all');
  expect(api.restoreTrash).toHaveBeenNthCalledWith(2, target);
  expect(document.body.textContent).toContain('still_in_trash 1');
  expect(document.body.textContent).toContain('Loops practice');
  expect(refresh).toHaveBeenCalledTimes(2);
  expect(api.listTrash.mock.calls.map(([request]) => request)).toEqual([target, target, target]);
});

it('loads saved problem details only on selection, strips active markup, and returns focus to the list', async () => {
  api.listTrash.mockResolvedValue({ items: [problem, blocked], nextCursor: null });
  api.getTrashMaterial.mockResolvedValue(preview);
  await render(<CourseTrashDialog courseTitle="Python Track" target={target} refreshOutline={vi.fn()} />);
  await click('label');
  expect(api.getTrashMaterial).not.toHaveBeenCalled();
  expect(document.querySelector('[role="dialog"]')?.className).toContain('max-w-[70rem]');

  const opener = button('view_details_for print() practice');
  await click('view_details_for print() practice');
  expect(api.getTrashMaterial).toHaveBeenCalledExactlyOnceWith({ ...target, materialId: problem.materialId }, { signal: expect.any(AbortSignal) });
  const pane = document.querySelector('[aria-label="preview_heading"]')!;
  expect(document.activeElement).toBe(pane.querySelector('h2'));
  expect(pane.textContent).toContain('Print the number given in the input.');
  expect(pane.textContent).toContain('Saved reference');
  expect(pane.textContent).toContain('print("<tag>")');
  expect(pane.textContent).toContain('preview_samples');
  expect(pane.querySelector('script, img, a[href], tag')).toBeNull();
  expect(pane.textContent).not.toContain('Untrusted content');
  expect(opener.getAttribute('aria-current')).toBe('true');
  expect(api.restoreTrash).not.toHaveBeenCalled();

  await click('back_to_list');
  expect(document.activeElement).toBe(opener);
  expect(pane.textContent).not.toContain('Print the number given in the input.');
});

it('retries a detail read and clears the preview after the item is restored', async () => {
  api.listTrash.mockResolvedValueOnce({ items: [problem], nextCursor: null })
    .mockResolvedValueOnce({ items: [], nextCursor: null });
  api.getTrashMaterial.mockRejectedValueOnce(new Error('Unavailable')).mockResolvedValueOnce(preview);
  api.restoreTrash.mockResolvedValue({ restoredCount: 1, blockedCount: 0 });
  const refresh = vi.fn().mockResolvedValue(undefined);
  await render(<CourseTrashDialog courseTitle="Python Track" target={target} refreshOutline={refresh} />);
  await click('label');
  await click('view_details_for print() practice');
  expect(document.querySelector('[role="alert"]')?.textContent).toContain('preview_error');
  await click('retry');
  expect(document.body.textContent).toContain('Print the number given in the input.');
  await click('restore_item print() practice');
  expect(api.restoreTrash).toHaveBeenCalledExactlyOnceWith({ ...target, materialId: problem.materialId });
  expect(api.getTrashMaterial).toHaveBeenCalledTimes(2);
  expect(document.body.textContent).not.toContain('Print the number given in the input.');
  expect(refresh).toHaveBeenCalledOnce();
  expect(document.activeElement).toBe(button('done'));
});

it('cancels the prior item when switching previews and never renders its late response', async () => {
  api.listTrash.mockResolvedValue({ items: [problem, blocked], nextCursor: null });
  let resolveOld: ((data: CourseTrashDetail) => void) | undefined;
  api.getTrashMaterial
    .mockImplementationOnce(() => new Promise<CourseTrashDetail>((resolve) => { resolveOld = resolve; }))
    .mockResolvedValueOnce({ ...preview, materialId: blocked.materialId, title: blocked.title, bodyHtml: '<p>Write a loop.</p>' });
  await render(<CourseTrashDialog courseTitle="Python Track" target={target} refreshOutline={vi.fn()} />);
  await click('label');
  await click('view_details_for print() practice');
  const oldSignal = api.getTrashMaterial.mock.calls[0]?.[1].signal as AbortSignal;
  expect(oldSignal.aborted).toBe(false);

  await click('view_details_for Loops practice');
  expect(oldSignal.aborted).toBe(true);
  await act(async () => resolveOld?.(preview));
  expect(document.body.textContent).toContain('Write a loop.');
  expect(document.body.textContent).not.toContain('Print the number given in the input.');
  expect(button('restore_item Loops practice').disabled).toBe(true);
});

it('retries reads and failed restores without losing the row', async () => {
  api.listTrash.mockRejectedValueOnce(new Error('List unavailable'))
    .mockResolvedValueOnce({ items: [problem], nextCursor: null })
    .mockResolvedValueOnce({ items: [], nextCursor: null });
  api.restoreTrash.mockRejectedValueOnce(new Error('Could not restore'))
    .mockResolvedValueOnce({ restoredCount: 1, blockedCount: 0 });
  await render(<CourseTrashDialog courseTitle="Python Track" target={target} refreshOutline={vi.fn()} />);
  await click('label');
  expect(document.querySelector('[role="alert"]')?.textContent).toContain('List unavailable');

  await click('retry');
  await click('restore_item print() practice');
  expect(document.querySelector('[role="alert"]')?.textContent).toContain('Could not restore');
  expect(button('restore_item print() practice').disabled).toBe(false);

  await click('restore_item print() practice');
  expect(document.body.textContent).toContain('empty_title');
  expect(button('restore_all').disabled).toBe(true);
});

it('confirms the reversible move without fetching a hard-delete impact', async () => {
  const confirm = vi.fn().mockResolvedValue(undefined);
  const close = vi.fn();
  await render(<MoveToTrashDialog itemTitle="print() practice" dependencyTitles={[]} onConfirm={confirm} onClose={close} />);
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain('move_body print() practice');
  expect(api.listTrash).not.toHaveBeenCalled();
  await click('move');
  expect(confirm).toHaveBeenCalledOnce();
  expect(close).toHaveBeenCalledOnce();
});
