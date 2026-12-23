// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { useNavigatorPanel } from './use-navigator-panel';

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);

let host: HTMLElement;
let root: ReturnType<typeof createRoot>;
const widthIs = (pixels: number) => vi.stubGlobal('matchMedia', (query: string) => ({
  matches: pixels >= Number(/min-width: (\d+)rem/.exec(query)![1]) * 16,
}));

function Panel({ dockAt }: { dockAt?: 'md' | 'lg' }) {
  const { open, toggle, triggerRef } = useNavigatorPanel('outline', true, dockAt);
  return (
    <>
      <button aria-expanded={open} onClick={toggle} ref={triggerRef} type="button" />
      {open ? <aside /> : null}
    </>
  );
}
const trigger = () => host.querySelector('button')!;
const shown = () => host.querySelector('aside') !== null;

beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(() => root.unmount());
  host.remove();
});

it('starts closed where it would cover the workspace, and opens on the first tap', async () => {
  widthIs(390);
  await act(() => root.render(<Panel />));
  expect(shown()).toBe(false);
  expect(trigger().getAttribute('aria-expanded')).toBe('false');

  await act(() => trigger().click());
  expect(shown()).toBe(true);
  expect(trigger().getAttribute('aria-expanded')).toBe('true');

  await act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });
  expect(shown()).toBe(false);
  expect(document.activeElement).toBe(trigger());
});

it('starts open where it has a column of its own', async () => {
  widthIs(1024);
  await act(() => root.render(<Panel />));
  expect(shown()).toBe(true);
});

it('uses the width the panel docks at, not one for every workspace', async () => {
  widthIs(800);
  await act(() => root.render(<Panel dockAt="lg" />));
  expect(shown()).toBe(false);
});
