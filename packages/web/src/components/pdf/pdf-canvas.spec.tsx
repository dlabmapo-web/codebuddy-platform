// @vitest-environment happy-dom
import React, { act, Component, useEffect, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, expect, it, vi } from 'vitest';
import { PdfCanvas as Canvas } from './pdf-canvas';
import { usePdf } from './pdf-query';
import { pdfApi } from '@/lib/pdf-api';

vi.mock('@/i18n', () => ({useLayoutTranslation:()=>({t:(key:string)=>key})}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('@/components/classroom/classroom-context',()=>({useClassroom:()=>null}));
vi.mock('@/lib/pdf-api', () => ({ pdfApi: { read: vi.fn() } }));
const publishObservation = vi.hoisted(() => vi.fn());
vi.mock('@/lib/monitoring/student-presence', () => ({ useStudentPresence: () => ({ publishObservation }) }));
vi.mock('next/dynamic', async () => {
  const { PdfEngine } = await import('./pdf-engine');
  return { default: () => PdfEngine };
});
vi.mock('react-pdf', () => ({
  pdfjs: { GlobalWorkerOptions: {} },
  // React-PDF's Suspense mode propagates failed loads to the page boundary.
  // The reader's callback mode must instead renew the URL inside the workspace.
  Document: function Document({ file, suspense = true, onLoadError, children }: {
    file: { url: string }; suspense?: boolean; onLoadError: () => void; children: React.ReactNode;
  }) {
    const notified = useRef(false);
    useEffect(() => {
      if (file.url === 'expired' && !notified.current) {
        notified.current = true;
        onLoadError();
      }
    }, [file.url, onLoadError]);
    if (file.url === 'expired') {
      if (suspense) throw new Error('PDF response expired');
      return <p>PDF loading failed</p>;
    }
    return <div>PDF ready{children}</div>;
  },
  Page: ({ pageNumber }: { pageNumber: number }) => <div>PDF page {pageNumber}</div>,
}));

function PdfCanvas(props: Omit<React.ComponentProps<typeof Canvas>, 'query'>) {
  const query = usePdf(props);
  return <Canvas {...props} query={query} />;
}

class WorkspaceBoundary extends Component<{ children: React.ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() { return this.state.failed ? <p>Workspace failed</p> : this.props.children; }
}

afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks(); });

function press(target: Element, key: string, options: KeyboardEventInit = {}) {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...options });
  act(() => { target.dispatchEvent(event); });
  return event;
}

it.each([1, 3])('turns a %i-page document only from the focused reader and its page arrows', async (pageCount) => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  vi.mocked(pdfApi.read).mockResolvedValue({ url: 'ready', pdf: { pageCount, originalFilename: 'slides.pdf' } } as never);
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(() => root.render(<QueryClientProvider client={queryClient}>
      <PdfCanvas academyId="academy" materialId="slides" />
    </QueryClientProvider>));
    await vi.waitFor(async () => {
      await act(async () => { await Promise.resolve(); });
      expect(host.textContent).toContain('PDF page 1');
    });
    const viewport = host.querySelector<HTMLElement>('[role="region"][aria-label="pdf.page"]')!;
    expect(viewport.tabIndex).toBe(0);
    expect(viewport.getAttribute('aria-keyshortcuts')?.split(' ').sort()).toEqual(
      ['ArrowLeft', 'ArrowRight', 'End', 'Home', 'PageDown', 'PageUp'],
    );
    const previous = host.querySelector<HTMLButtonElement>('[aria-label="pdf.previous_page"]')!;
    const next = host.querySelector<HTMLButtonElement>('[aria-label="pdf.next_page"]')!;
    const number = host.querySelector<HTMLInputElement>('input[aria-label="pdf.page"]')!;
    const check = (page: number) => {
      expect(viewport.textContent).toContain('PDF page ' + page);
      expect(number.value).toBe(String(page));
      expect(previous.disabled).toBe(page === 1);
      expect(next.disabled).toBe(page === pageCount);
      expect(viewport.querySelector(`[data-collab-anchor="pdf-page:${page}"]`)).not.toBeNull();
    };
    expect(document.activeElement).not.toBe(viewport);
    viewport.focus();
    const turn = (key: string, page: number) => {
      const event = press(viewport, key);
      check(Math.min(page, pageCount));
      expect(event.defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(viewport);
    };
    turn('ArrowRight', 2);
    for (const modifier of ['ctrlKey', 'metaKey', 'altKey', 'shiftKey', 'isComposing']) {
      expect(press(viewport, 'ArrowLeft', { [modifier]: true }).defaultPrevented).toBe(false);
    }
    for (const key of ['Tab', 'Escape', ' ', 'Enter', 'ArrowDown']) {
      expect(press(viewport, key).defaultPrevented).toBe(false);
    }
    viewport.addEventListener('keydown', event => event.preventDefault(), { once: true });
    press(viewport, 'Home');
    expect(press(viewport, 'Home', { keyCode: 229 }).defaultPrevented).toBe(false);
    expect(press(viewport, 'ArrowRight', { repeat: true }).defaultPrevented).toBe(true);
    check(Math.min(2, pageCount));
    viewport.scrollTop = 16;
    turn('ArrowRight', 3);
    expect(viewport.scrollTop).toBe(pageCount === 1 ? 16 : 0);
    viewport.scrollTop = 25;
    turn('ArrowRight', 3);
    expect(viewport.scrollTop).toBe(25);
    turn('ArrowLeft', 2);
    turn('PageUp', 1);
    turn('ArrowLeft', 1);
    turn('PageDown', 2);
    turn('End', 3);
    turn('Home', 1);
    for (const input of host.querySelectorAll('input')) {
      input.focus();
      expect(press(input, 'End').defaultPrevented).toBe(false);
      check(1);
    }
    if (pageCount > 1) {
      viewport.focus();
      act(() => {
        for (const key of ['ArrowRight', 'ArrowRight', 'ArrowRight', 'ArrowLeft']) {
          viewport.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
        }
      });
      check(2);
      turn('Home', 1);
      next.focus();
      press(next, 'PageDown');
      check(2);
      press(next, 'ArrowRight');
      check(3);
      expect(document.activeElement).toBe(viewport);
      previous.focus();
      press(previous, 'Home');
      check(1);
      expect(document.activeElement).toBe(viewport);
    }
    expect(publishObservation).toHaveBeenLastCalledWith('slides', { pdfPage: 1 });
    expect(pdfApi.read).toHaveBeenCalledTimes(1);
  } finally {
    await act(() => root.unmount());
    queryClient.clear();
    host.remove();
  }
});

it('opens in Fit page and keeps the chosen fit mode when turning a page', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  vi.mocked(pdfApi.read).mockResolvedValue({ url: 'ready', pdf: { pageCount: 2, originalFilename: 'lesson.pdf' } } as never);
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(() => root.render(<QueryClientProvider client={queryClient}>
      <PdfCanvas academyId="academy" materialId="pdf" />
    </QueryClientProvider>));
    await vi.waitFor(async () => {
      await act(async () => { await Promise.resolve(); });
      expect(host.textContent).toContain('PDF page 1');
    });

    const [fitWidth, fitPage] = ['pdf.fit_width', 'pdf.fit_page'].map((label) =>
      Array.from(host.querySelectorAll<HTMLButtonElement>('button[aria-pressed]')).find((button) => button.textContent === label)!,
    );
    expect(fitPage.getAttribute('aria-pressed')).toBe('true');
    expect(fitWidth.getAttribute('aria-pressed')).toBe('false');

    await act(() => fitWidth.click());
    expect(fitWidth.getAttribute('aria-pressed')).toBe('true');
    await act(() => host.querySelector<HTMLButtonElement>('button[aria-label="pdf.next_page"]')!.click());
    expect(host.textContent).toContain('PDF page 2');
    expect(fitWidth.getAttribute('aria-pressed')).toBe('true');

    const zoom = host.querySelector<HTMLInputElement>('input[aria-label="pdf.zoom"]')!;
    const setValue = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!;
    await act(() => {
      setValue.call(zoom, '150');
      zoom.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(zoom.value).toBe('150');
    expect(fitWidth.getAttribute('aria-pressed')).toBe('false');
    expect(fitPage.getAttribute('aria-pressed')).toBe('false');
  } finally {
    await act(() => root.unmount());
    queryClient.clear();
    host.remove();
  }
});

it('keeps every reader control in one bar under the page, as in Elice', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  vi.mocked(pdfApi.read).mockResolvedValue({ url: 'ready', pdf: { pageCount: 2, originalFilename: 'lesson.pdf' } } as never);
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(() => root.render(<QueryClientProvider client={queryClient}>
      <PdfCanvas academyId="academy" materialId="pdf" />
    </QueryClientProvider>));
    await vi.waitFor(async () => {
      await act(async () => { await Promise.resolve(); });
      expect(host.textContent).toContain('PDF page 1');
    });

    const bars = host.querySelectorAll('[role="group"][aria-label="pdf.controls"]');
    expect(bars).toHaveLength(1);
    const bar = bars[0];
    for (const control of ['pdf.zoom_out', 'pdf.zoom', 'pdf.zoom_in', 'pdf.previous_page', 'pdf.page', 'pdf.next_page', 'pdf.download', 'pdf.fullscreen'])
      expect(bar.querySelector(`[aria-label="${control}"]`), control).not.toBeNull();
    expect(bar.textContent).toContain('pdf.fit_width');
    expect(bar.textContent).toContain('pdf.fit_page');
    // Nothing sits above the page: the bar follows it and is the reader's last part.
    const page = Array.from(host.querySelectorAll('div')).find((node) => node.textContent === 'PDF page 1')!;
    expect(page.compareDocumentPosition(bar) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(host.querySelector('[data-testid="pdf-reader"]')!.lastElementChild).toBe(bar);
    // Left to right: zoom and fit, then page turning, then download and fullscreen.
    const order = ['pdf.zoom', 'pdf.page', 'pdf.download'].map((label) => bar.querySelector(`[aria-label="${label}"]`)!);
    expect(order[0].compareDocumentPosition(order[1]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(order[1].compareDocumentPosition(order[2]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  } finally {
    await act(() => root.unmount());
    queryClient.clear();
    host.remove();
  }
});

it('renews a failed PDF without losing the surrounding code workspace', async () => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  const pdf = { pageCount: 2, originalFilename: 'lesson.pdf' };
  vi.mocked(pdfApi.read)
    .mockResolvedValueOnce({ url: 'expired', pdf } as never)
    .mockResolvedValue({ url: 'renewed', pdf } as never);
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  try {
    await act(() => root.render(<QueryClientProvider client={queryClient}>
      <WorkspaceBoundary><input aria-label="Code draft" defaultValue={'print("kept")'} />
        <PdfCanvas academyId="academy" materialId="pdf" />
      </WorkspaceBoundary>
    </QueryClientProvider>));
    await vi.waitFor(async () => {
      await act(async () => { await Promise.resolve(); });
      expect(host.textContent).toContain('PDF ready');
    });
    expect(pdfApi.read).toHaveBeenCalledTimes(2);
    expect(host.querySelector<HTMLInputElement>('input[aria-label="Code draft"]')?.value).toBe('print("kept")');
    expect(host.textContent).not.toContain('Workspace failed');
  } finally {
    await act(() => root.unmount()); queryClient.clear(); host.remove();
  }
});

it('realigns to an unchanged student page only on an explicit alignment', async () => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  vi.mocked(pdfApi.read).mockResolvedValue({ url: 'ready', pdf: { pageCount: 2, originalFilename: 'lesson.pdf' } } as never);
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  const render = (revision: number) => act(() => root.render(<QueryClientProvider client={queryClient}>
    <PdfCanvas academyId="academy" materialId="pdf" observing initialPage={1} alignmentRevision={revision} />
  </QueryClientProvider>));
  try {
    await render(1);
    await vi.waitFor(async () => { await act(async () => { await Promise.resolve(); }); expect(host.textContent).toContain('PDF page 1'); });
    const viewport = host.querySelector<HTMLElement>('[role="region"]')!;
    viewport.focus();
    press(viewport, 'ArrowRight');
    expect(host.textContent).toContain('PDF page 2');
    await render(1);
    expect(host.textContent).toContain('PDF page 2');
    await render(2);
    expect(host.textContent).toContain('PDF page 1');
    expect(publishObservation).not.toHaveBeenCalled();
  } finally {
    await act(() => root.unmount()); queryClient.clear(); host.remove();
  }
});
