// @vitest-environment happy-dom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { Editor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import { TableKit } from '@tiptap/extension-table';
import { lessonVideoHtml, type LessonVideo } from '@cove/shared';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.mock('@/i18n', () => ({ useLocale: () => 'en' }));
vi.mock('next/dynamic', () => ({ default: () => function Lazy(props: { file?: File; onInsert?: (video: LessonVideo) => void }) {
  return props.onInsert ? <button data-testid="dialog" data-file={props.file?.name} onClick={() => props.onInsert!(youtube)} /> : <div data-testid="player" />;
} }));
import { LessonVideoAuthoringContext } from '@/components/video/lesson-video-target';
import { insertLessonVideo, LessonDocument, LessonVideoNode } from './lesson-video-node';
import { RichEditor } from './RichEditor';

const youtube: LessonVideo = { kind: 'youtube', videoId: 'M7lc1UVf-VE' };
const uploaded: LessonVideo = { kind: 'upload', assetId: '11111111-1111-4111-8111-111111111111' };
const id = '22222222-2222-4222-8222-222222222222';
const authoring = { target: { academyId: id, courseId: id, lectureId: id }, sources: ['upload' as const, 'youtube' as const] };
let host: HTMLDivElement, root: Root;

beforeEach(() => {
  vi.stubGlobal('React', React); vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

const button = () => host.querySelector('button[title="Add video"]');
async function show(props: Partial<React.ComponentProps<typeof RichEditor>>, context: typeof authoring | null = authoring) {
  const onChange = vi.fn();
  await act(async () => root.render(<LessonVideoAuthoringContext.Provider value={context}><RichEditor value="<p>Text</p>" onChange={onChange} {...props} /></LessonVideoAuthoringContext.Provider>));
  return onChange;
}

it('offers videos only where the form asks for them and the deployment allows them', async () => {
  await show({ videos: true });
  expect(button()).not.toBeNull();
  await show({});
  expect(button()).toBeNull();
  await show({ videos: true }, null);
  expect(button()).toBeNull();
});

it('adds the chosen video to the text and removes it again', async () => {
  const onChange = await show({ videos: true });
  await act(async () => { button()!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true })); });
  await act(async () => { host.querySelector<HTMLButtonElement>('[data-testid=dialog]')!.click(); });
  expect(onChange.mock.lastCall![0]).toContain(`<p>Text</p>${lessonVideoHtml(youtube)}`);
  expect(host.querySelector('[data-testid=dialog]')).toBeNull();
  await act(async () => { host.querySelector<HTMLButtonElement>('button[aria-label="Remove video"]')!.click(); });
  expect(onChange.mock.lastCall![0]).not.toContain('data-lesson');
});

function edit(content: string) {
  const editor = new Editor({ extensions: [LessonDocument, LessonVideoNode, StarterKit.configure({ document: false }), TableKit], content });
  return editor;
}

it('keeps the videos of a text it opens, in order', () => {
  const html = `<p>A</p>${lessonVideoHtml(uploaded)}<p>B</p>${lessonVideoHtml(youtube)}<p>C</p>`;
  const editor = edit(html);
  expect(editor.getHTML()).toBe(html);
  editor.destroy();
});

it('puts a video after the list being edited, never inside it, and in place of an empty line', () => {
  const list = edit('<ul><li><p>One</p></li></ul><p>After</p>');
  list.commands.setTextSelection(4);
  insertLessonVideo(list, uploaded);
  expect(list.getHTML()).toBe(`<ul><li><p>One</p></li></ul>${lessonVideoHtml(uploaded)}<p>After</p>`);
  list.destroy();
  const empty = edit('<p>One</p><p></p><p>Two</p>');
  empty.commands.setTextSelection(6);
  insertLessonVideo(empty, uploaded);
  expect(empty.getHTML()).toBe(`<p>One</p>${lessonVideoHtml(uploaded)}<p>Two</p>`);
  empty.destroy();
});

it('ignores a block that names no real video', () => {
  const editor = edit('<p>A</p><div data-lesson-video="../../etc"></div><p>B</p>');
  expect(editor.getHTML()).not.toContain('data-lesson');
  editor.destroy();
});
