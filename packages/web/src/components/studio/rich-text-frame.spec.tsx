// @vitest-environment happy-dom
import React, { act } from 'react';
import { createRoot, hydrateRoot, type Root } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { PrivateImageContext } from '@/components/editor/private-image-context';

vi.mock('@/lib/theme/theme-provider', () => ({ useTheme: () => ({ theme: 'light' }) }));
vi.mock('@/i18n', () => ({ useLayoutTranslation: () => ({ t: () => 'View text for translation' }) }));
import { ExerciseImageProvider, ManualImageProvider } from './lesson-image-providers';
import { RichTextFrame } from './rich-text-frame';

const id = '11111111-1111-4111-8111-111111111111';
const content = `<p>Find the shelter</p><img src="cove-asset:${id}" alt="map.png">`;
let host: HTMLDivElement, root: Root;
const srcdoc = () => host.querySelector('iframe')?.getAttribute('srcdoc') ?? '';

beforeEach(() => {
  vi.stubGlobal('React', React); vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  (window as unknown as { happyDOM: { settings: { disableIframePageLoading: boolean } } }).happyDOM.settings.disableIframePageLoading = true;
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

it('puts scoped picture URLs in the initial HTML for saved exercises and written responses', () => {
  const body = <RichTextFrame content={content} title="Problem" translateProse />;
  const scope = { academyId: 'a', materialId: 'm', classId: 'c' };
  const exercise = renderToString(<ExerciseImageProvider academyId="a" materialId="m">{body}</ExerciseImageProvider>);
  expect(exercise).toContain(`src="/api/learn/lesson-images/${id}?kind=exercise&amp;academyId=a&amp;materialId=m"`);
  const manual = renderToString(<ManualImageProvider scope={scope}>{body}</ManualImageProvider>);
  expect(manual).toContain(`src="/api/learn/lesson-images/${id}?kind=manual&amp;academyId=a&amp;materialId=m&amp;classId=c"`);
  expect(manual).toContain('crossorigin="anonymous"');
  expect(manual).not.toContain('cove-asset:');
});

it('keeps an unsaved local picture out of the signed-in file route', async () => {
  const view = <ExerciseImageProvider academyId="a" materialId="m" local={new Map([[`cove-asset:${id}`, 'blob:local']])}>
    <RichTextFrame content={content} title="Problem" translateProse />
  </ExerciseImageProvider>;
  expect(renderToString(view)).not.toContain('/api/learn/lesson-images/');
  await act(async () => root.render(view));
  expect(host.querySelector('img')?.getAttribute('src')).toBe('blob:local');
});

it('shows a private picture once the page resolver returns it', async () => {
  const resolve = vi.fn(async () => 'data:image/png;base64,AAAA');
  await act(async () => root.render(<PrivateImageContext.Provider value={resolve}><RichTextFrame content={content} title="Problem" /></PrivateImageContext.Provider>));
  expect(resolve).toHaveBeenCalledWith(`cove-asset:${id}`);
  expect(srcdoc()).toContain('src="data:image/png;base64,AAAA"');
  expect(srcdoc()).not.toContain('cove-asset:');
});

it('leaves the alt text, not a broken image, when the picture cannot be read', async () => {
  const resolve = vi.fn(async () => { throw new Error('not allowed'); });
  await act(async () => root.render(<PrivateImageContext.Provider value={resolve}><RichTextFrame content={content} title="Problem" /></PrivateImageContext.Provider>));
  expect(srcdoc()).toContain('<span class="cove-image-missing">map.png</span>');
});

it('needs no resolver for statements without private pictures, and shows alt text where none is given', async () => {
  await act(async () => root.render(<RichTextFrame content="<p>Plain</p>" title="Problem" />));
  expect(srcdoc()).toContain('<p>Plain</p>');
  await act(async () => root.render(<RichTextFrame content={content} title="Problem" />));
  expect(srcdoc()).toContain('<span class="cove-image-missing">map.png</span>');
});

const linkUrl = 'https://trends.example.test/trends/';
const linkedContent = `<p><a href="${linkUrl}" target="_self"><strong>Google Trends</strong></a> <a href="javascript:void(0)">Unsupported</a></p>`;

it('lets opted-in frame links open native tabs without enabling scripts or top navigation', async () => {
  await act(async () => root.render(<RichTextFrame content={linkedContent} title="Student preview" openLinksInNewTab />));

  const frame = host.querySelector('iframe')!;
  expect(frame.getAttribute('sandbox')).toBe('allow-same-origin allow-popups allow-popups-to-escape-sandbox');
  frame.dispatchEvent(new Event('load'));

  const [link, unsupported] = frame.contentDocument!.querySelectorAll('a');
  expect(link.href).toBe(linkUrl);
  expect(link.target).toBe('_blank');
  expect(link.rel).toBe('noopener noreferrer');
  expect(unsupported.hasAttribute('href')).toBe(false);
});

it('keeps the original sandbox and link targets for frames that do not opt in', async () => {
  await act(async () => root.render(<RichTextFrame content={linkedContent} title="Problem" />));

  const frame = host.querySelector('iframe')!;
  expect(frame.getAttribute('sandbox')).toBe('allow-same-origin');
  expect(frame.contentDocument!.querySelector('a')?.target).toBe('_self');
});

it('renders ordinary student text in the page while preview stays sandboxed', async () => {
  const html = '<p>예제 <code>안녕하세요</code></p><pre>안녕</pre><kbd>입력</kbd><samp>출력</samp>';
  await act(async () => root.render(<RichTextFrame title="Preview" content={html} />));
  expect(host.querySelector('iframe')?.getAttribute('translate')).toBe('no');
  await act(async () => root.render(<RichTextFrame title="Problem" content={html} translateProse />));
  expect(host.querySelector('iframe, details')).toBeNull();
  const reader = host.querySelector('[data-lesson-body]')!;
  expect(reader.getAttribute('translate')).toBe('yes');
  expect(reader.querySelectorAll('[translate="no"]')).toHaveLength(4);
  expect(reader.querySelector('code')?.textContent).toBe('안녕하세요');
  await act(async () => root.render(<RichTextFrame title="Preview" content={html} />));
  expect(host.querySelector('[data-lesson-body]')).toBeNull();
  expect(host.querySelector('iframe')?.getAttribute('sandbox')).toBe('allow-same-origin');
});

it('keeps translated text intact when private pictures arrive and replaces it on navigation', async () => {
  let finish!: (url: string) => void;
  const resolve = vi.fn(() => new Promise<string>(done => { finish = done; }));
  const view = (source: string) => <PrivateImageContext.Provider value={resolve}>
    <RichTextFrame title="Problem" content={source} translateProse />
  </PrivateImageContext.Provider>;
  await act(async () => root.render(view(content)));
  const paragraph = host.querySelector('p')!;
  paragraph.textContent = '번역된 내용';
  await act(async () => finish('https://example.test/image.png'));
  expect(host.querySelector('img')?.getAttribute('src')).toBe('https://example.test/image.png');
  expect(host.querySelector('p')?.textContent).toBe('번역된 내용');
  expect(resolve).toHaveBeenCalledTimes(1);
  await act(async () => root.render(view('<p>Next question</p>')));
  expect(host.querySelector('p')?.textContent).toBe('Next question');
});

it('holds a place for a private picture until it loads, and shows alt text when its address is refused', async () => {
  const url = `/api/learn/lesson-images/${id}?kind=exercise`;
  const view = <PrivateImageContext.Provider value={async () => url}><RichTextFrame title="Problem" content={content} translateProse /></PrivateImageContext.Provider>;
  await act(async () => root.render(view));
  const image = host.querySelector('img')!;
  expect(image.getAttribute('src')).toBe(url);
  expect(image.dataset.loaded).toBeUndefined();
  image.dispatchEvent(new Event('load'));
  expect(image.dataset.loaded).toBe('true');
  image.dispatchEvent(new Event('error'));
  expect(host.querySelector('.cove-image-missing')?.textContent).toBe('map.png');
});

it('keeps the browser translation when Chrome translates before hydration', async () => {
  const view = <RichTextFrame title="Question" content="<p>문제 설명</p><code>안녕</code>" translateProse />;
  await act(async () => root.unmount());
  host.innerHTML = renderToString(view);
  const original = host.querySelector('p')!;
  original.innerHTML = '<font><font>Problem description</font></font>';
  const onRecoverableError = vi.fn();
  await act(async () => { root = hydrateRoot(host, view, { onRecoverableError }); });
  expect(onRecoverableError).not.toHaveBeenCalled();
  expect(host.querySelector('p')).toBe(original);
  expect(original.textContent).toBe('Problem description');
  expect(host.querySelector('code')?.textContent).toBe('안녕');
});

it('offers a plain reading copy for unsupported imports without moving markup, literals or answers into the page', async () => {
  const content = '<p>Read <b>this</b>.</p><p>다음 줄</p><pre><code>source</code></pre><img alt="diagram"><p hidden>secret</p>';
  await act(async () => root.render(<RichTextFrame title="Problem" content={content} translateProse />));
  const details = host.querySelector('details')!;
  expect(host.querySelector('iframe')?.getAttribute('sandbox')).toBe('allow-same-origin');
  expect(details.open).toBe(false);
  expect(details.querySelector('p[translate="yes"]')?.textContent).toBe('Read this.\n다음 줄');
  expect(details.querySelector('img,b,code,pre')).toBeNull();
  await act(async () => root.render(<RichTextFrame title="Problem" content="<p>Other</p>" translateProse />));
  expect(host.textContent).not.toContain('Read this');
  await act(async () => root.render(<RichTextFrame title="Preview" content={content} />));
  expect(host.querySelector('details')).toBeNull();
});
