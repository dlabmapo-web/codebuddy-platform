// @vitest-environment happy-dom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { PrivateImageContext } from '@/components/editor/private-image-context';

vi.mock('@/lib/theme/theme-provider', () => ({ useTheme: () => ({ theme: 'light' }) }));
vi.mock('@/i18n', () => ({ useLayoutTranslation: () => ({ t: () => 'View text for translation' }) }));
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

it('opts student prose in only after protecting literal code in the sandbox', async () => {
  const html = '<p>예제 <code>안녕하세요</code></p><pre>안녕</pre><kbd>입력</kbd><samp>출력</samp>';
  await act(async () => root.render(<RichTextFrame title="Preview" content={html} />));
  const frame = host.querySelector('iframe')!;
  expect(frame.getAttribute('translate')).toBe('no');
  expect(srcdoc()).toContain('<html translate="no">');
  await act(async () => root.render(<RichTextFrame title="Problem" content={html} translateProse />));
  frame.dispatchEvent(new Event('load'));
  frame.dispatchEvent(new Event('load'));
  expect(frame.getAttribute('translate')).toBe('yes');
  expect(frame.getAttribute('sandbox')).toBe('allow-same-origin');
  const reader = frame.contentDocument!.getElementById('cove-rich-text-root')!;
  expect(reader.getAttribute('translate')).toBe('yes');
  expect(reader.querySelectorAll('[translate="no"]')).toHaveLength(4);
  expect(reader.querySelector('code')?.textContent).toBe('안녕하세요');
  await act(async () => root.render(<RichTextFrame title="Preview" content={html} />));
  frame.dispatchEvent(new Event('load'));
  expect(frame.contentDocument!.getElementById('cove-rich-text-root')?.getAttribute('translate')).not.toBe('yes');
});

it('offers a plain reading copy for late frames without moving markup, literals or answers into the page', async () => {
  const content = '<p>Read <b>this</b>.</p><p>다음 줄</p><pre><code>source</code></pre><img alt="diagram"><p hidden>secret</p>';
  await act(async () => root.render(<RichTextFrame title="Problem" content={content} translateProse />));
  const details = host.querySelector('details')!;
  expect(details.open).toBe(false);
  expect(details.querySelector('p[translate="yes"]')?.textContent).toBe('Read this.\n다음 줄');
  expect(details.querySelector('img,b,code,pre')).toBeNull();
  await act(async () => root.render(<RichTextFrame title="Problem" content="<p>Other</p>" translateProse />));
  expect(host.textContent).not.toContain('Read this');
  await act(async () => root.render(<RichTextFrame title="Preview" content={content} />));
  expect(host.querySelector('details')).toBeNull();
});
