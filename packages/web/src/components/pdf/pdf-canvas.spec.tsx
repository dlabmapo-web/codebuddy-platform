// @vitest-environment happy-dom
import React, { act, Component, useEffect, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, expect, it, vi } from 'vitest';
import { PdfCanvas } from './pdf-canvas';
import { pdfApi } from '@/lib/pdf-api';

vi.mock('@/i18n', () => ({useLayoutTranslation:()=>({t:(key:string)=>key})}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('@/components/classroom/classroom-context',()=>({useClassroom:()=>null}));
vi.mock('@/lib/pdf-api', () => ({ pdfApi: { read: vi.fn() } }));
vi.mock('@/lib/monitoring/student-presence', () => ({ useStudentPresence: () => ({ publishObservation: vi.fn() }) }));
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

class WorkspaceBoundary extends Component<{ children: React.ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() { return this.state.failed ? <p>Workspace failed</p> : this.props.children; }
}

afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks(); });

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
    await act(() => host.querySelector<HTMLButtonElement>('button[aria-label="pdf.next_page"]')!.click());
    expect(host.textContent).toContain('PDF page 2');
    await render(1);
    expect(host.textContent).toContain('PDF page 2');
    await render(2);
    expect(host.textContent).toContain('PDF page 1');
  } finally {
    await act(() => root.unmount()); queryClient.clear(); host.remove();
  }
});
