// @vitest-environment happy-dom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { lessonVideoHtml, type LessonVideoRead, type LessonVideoScope } from '@cove/shared';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const read = vi.hoisted(() => vi.fn());
vi.mock('@/lib/video-api', () => ({ lessonVideoApi: { read } }));
vi.mock('@/lib/theme/theme-provider', () => ({ useTheme: () => ({ theme: 'light' }) }));
vi.mock('@/i18n', () => ({ useLocale: () => 'en', useLayoutTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('next/dynamic', () => ({ default: () => function Player(props: { embeddedBase?: string; videoId?: string }) { return <div data-player={props.embeddedBase ?? props.videoId} />; } }));
import { ChoiceRich } from '@/components/manual/choice-options';
import { RichTextFrame } from '@/components/studio/rich-text-frame';
import { LessonVideoScopeProvider } from './lesson-video';

const id = (n: number) => `${n}1111111-1111-4111-8111-111111111111`;
const [academyId, materialId, first, second, classId, submissionId] = [1, 2, 3, 4, 5, 6].map(id) as [string, string, string, string, string, string];
const upload = (assetId: string) => lessonVideoHtml({ kind: 'upload', assetId });
const video = (assetId: string, state: LessonVideoRead['state'] = 'READY') => ({ id: assetId, state, durationMs: 1000, masterPath: 'm', mp4Path: 'p', posterPath: 'j', renditions: [] });
const scope: LessonVideoScope = { kind: 'material', academyId, id: materialId };
let host: HTMLDivElement, root: Root;
/** Reports everything outside a closed section as in view; happy-dom's own never reports. */
class InView {
  constructor(private readonly report: (entries: Array<{ isIntersecting: boolean }>) => void) {}
  observe(node: Element) { queueMicrotask(() => this.report([{ isIntersecting: !node.closest('details:not([open])') }])); }
  disconnect() {}
}

beforeEach(() => {
  vi.stubGlobal('React', React); vi.stubGlobal('IntersectionObserver', InView); vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  (window as unknown as { happyDOM: { settings: { disableIframePageLoading: boolean } } }).happyDOM.settings.disableIframePageLoading = true;
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); read.mockReset(); });

async function show(node: React.ReactNode, at: LessonVideoScope | null = scope) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => { root.render(<QueryClientProvider client={client}><LessonVideoScopeProvider scope={at}>{node}</LessonVideoScopeProvider></QueryClientProvider>); });
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
}
const players = () => [...host.querySelectorAll('[data-player]')].map((node) => node.getAttribute('data-player'));

it('plays videos between the paragraphs, asking once for the whole text', async () => {
  read.mockResolvedValue([video(first), video(second)]);
  await show(<RichTextFrame title="Problem" content={`<p>Before</p>${upload(first)}<p>Between</p>${upload(second)}<p></p>`} />);
  expect(read).toHaveBeenCalledExactlyOnceWith(scope, [first, second]);
  expect(players()).toEqual([first, second].map((asset) => `/api/learn/lesson-videos/${academyId}/material/${materialId}/-/-/${asset}/`));
  const frames = [...host.querySelectorAll('iframe')];
  // The empty line the editor keeps after a video leaves no gap.
  expect(frames).toHaveLength(2);
  const following = Node.DOCUMENT_POSITION_FOLLOWING;
  const player = host.querySelector('[data-player]')!;
  expect(frames[0]!.compareDocumentPosition(player) & following).toBeTruthy();
  expect(player.compareDocumentPosition(frames[1]!) & following).toBeTruthy();
  expect(frames.map((frame) => frame.getAttribute('sandbox'))).toEqual(['allow-same-origin', 'allow-same-origin']);
});

it('asks nothing for a YouTube video or a text without one', async () => {
  await show(<><RichTextFrame title="A" content="<p>Plain</p>" /><RichTextFrame title="B" content={lessonVideoHtml({ kind: 'youtube', videoId: 'M7lc1UVf-VE' })} /></>);
  expect(read).not.toHaveBeenCalled();
  expect(players()).toEqual(['M7lc1UVf-VE']);
});

it('says when a video is still being prepared, or cannot be played here', async () => {
  read.mockResolvedValue([video(first, 'PREPARING'), video(second, 'FAILED')]);
  await show(<RichTextFrame title="Problem" content={upload(first) + upload(second) + upload(id(9))} />);
  expect(players()).toEqual([]);
  expect([...host.querySelectorAll('[role=status]')].map((node) => node.textContent)).toEqual([
    'This video is being prepared. It will appear here when it is ready.', 'This video cannot be played.', 'This video cannot be played.']);
});

it('labels the video where a text is compared without a course', async () => {
  await show(<RichTextFrame title="Problem" content={upload(first)} />, null);
  expect(read).not.toHaveBeenCalled();
  expect(host.querySelector('[role=status]')?.textContent).toBe('Video');
});

it('reads a past answer through that answer', async () => {
  read.mockResolvedValue([video(first)]);
  await show(<ChoiceRich content={`<p>Q</p>${upload(first)}`} scope={{ academyId, materialId, classId, submissionId }} />, null);
  expect(read).toHaveBeenCalledWith({ kind: 'submission', academyId, id: materialId, classId, extra: submissionId }, [first]);
  expect(players()).toEqual([`/api/learn/lesson-videos/${academyId}/submission/${materialId}/${classId}/${submissionId}/${first}/`]);
});

it('loads nothing for a video in a closed section', async () => {
  await show(<details><RichTextFrame title="Problem" content={upload(first) + lessonVideoHtml({ kind: 'youtube', videoId: 'M7lc1UVf-VE' })} /></details>);
  expect(host.querySelectorAll('[data-testid=lesson-text-video]')).toHaveLength(2);
  expect(players()).toEqual([]);
  expect(read).not.toHaveBeenCalled();
});
