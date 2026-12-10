// @vitest-environment happy-dom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { RichEditor } from './RichEditor';

vi.mock('@/i18n', () => ({ useLocale: () => 'en' }));

const content = '<p>Google Trends - <a href="#trends" target="_self"><strong>💡여기💡</strong></a></p>';

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal('React', React);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('opens an existing formatted link in a new tab without changing the draft', async () => {
  const open = vi.spyOn(window, 'open').mockReturnValue(null);
  const onChange = vi.fn();
  await act(async () => root.render(<RichEditor value={content} onChange={onChange} openLinksInNewTab />));
  onChange.mockClear();

  const link = host.querySelector('a strong')!;
  const click = new MouseEvent('click', { bubbles: true, cancelable: true });
  await act(() => { link.dispatchEvent(click); });

  expect(open).toHaveBeenCalledExactlyOnceWith(new URL('#trends', document.baseURI).href, '_blank', 'noopener,noreferrer');
  expect(click.defaultPrevented).toBe(true);
  expect(onChange).not.toHaveBeenCalled();
});

it('leaves ordinary text and links in other editing surfaces alone', async () => {
  const open = vi.spyOn(window, 'open').mockReturnValue(null);
  const onChange = vi.fn();
  await act(async () => root.render(<RichEditor value={content} onChange={onChange} openLinksInNewTab />));
  const click = (target: Element) => target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  await act(() => { click(host.querySelector('.tiptap p')!); });

  await act(async () => root.render(<RichEditor value={content} onChange={onChange} />));
  await act(() => { click(host.querySelector('a strong')!); });
  expect(open).not.toHaveBeenCalled();
});

it('does not follow links when selecting their text or when no destination is valid', async () => {
  const open = vi.spyOn(window, 'open').mockReturnValue(null);
  const onChange = vi.fn();
  await act(async () => root.render(<RichEditor value={content} onChange={onChange} openLinksInNewTab />));
  const text = host.querySelector('a strong')!;
  const selection = window.getSelection()!;
  selection.selectAllChildren(text);
  const click = () => text.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  await act(() => { click(); });
  expect(open).not.toHaveBeenCalled();

  selection.removeAllRanges();
  // The editor normally strips unsupported schemes before rendering.
  text.closest('a')!.setAttribute('href', 'javascript:void(0)');
  await act(() => { click(); });
  expect(open).not.toHaveBeenCalled();
});
