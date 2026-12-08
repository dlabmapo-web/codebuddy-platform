// @vitest-environment happy-dom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, expect, it, vi } from 'vitest';

import { TeachingClasses } from './teaching-classes';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('next/link', () => ({
  default: ({ children, href, className }: { children: React.ReactNode; href: string; className?: string }) =>
    <a className={className} href={href}>{children}</a>,
}));
vi.mock('@/lib/routes', () => ({ routes: { academy: (slug: string) => `/academy/${slug}` } }));
vi.mock('@/components/studio/academy-route-provider', () => ({ useAcademySlug: () => 'mapo' }));
vi.mock('@/lib/orpc', () => ({ orpc: { monitoring: { listAssignedClasses: vi.fn() } } }));
vi.mock('@/lib/server-read', () => ({ claimServerRead: () => true }));
vi.mock('../../_components/live-badges', () => ({ ConnectionBadge: () => null }));
vi.mock('@/lib/monitoring/use-assigned-class-presence', () => ({
  useAssignedClassPresence: () => ({
    state: 'live',
    counts: {
      idle: { online: 0, solving: 0 },
      solving: { online: 2, solving: 2 },
      online: { online: 1, solving: 0 },
    },
  }),
}));

afterEach(() => { vi.unstubAllGlobals(); });

const summary = (classId: string) => ({
  classId,
  name: `Class ${classId}`,
  description: null,
  courseCount: 1,
  studentCount: 3,
});

it('marks a live class in red as QA asked, and leaves idle classes calm (QA T-01)', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const queryClient = new QueryClient();
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(() => root.render(<QueryClientProvider client={queryClient}>
      <TeachingClasses academyId="academy" serverReadToken="token"
        initialClasses={['idle', 'online', 'solving'].map(summary) as never} />
    </QueryClientProvider>));

    const cards = Array.from(host.querySelectorAll('li'));
    expect(cards.map((card) => card.querySelector('h2')!.textContent)).toEqual(['Class solving', 'Class online', 'Class idle']);
    const [solving, online, idle] = cards;
    const pill = (card: Element) => Array.from(card.querySelectorAll('span')).find((node) => node.textContent === 'classes.live_badge');
    const figure = (card: Element, label: string) =>
      Array.from(card.querySelectorAll('dt')).find((node) => node.textContent === label)!.nextElementSibling!;

    expect(pill(solving)!.className).toContain('bg-danger');
    expect(figure(solving, 'classes.stat_solving').className).toContain('text-danger');
    expect(figure(solving, 'classes.stat_solving').textContent).toBe('2');

    // Online but nobody solving: the class is live, its solving figure is not.
    expect(pill(online)!.className).toContain('bg-danger');
    expect(figure(online, 'classes.stat_solving').className).not.toContain('danger');
    expect(figure(online, 'classes.stat_online').className).toContain('text-brand');

    expect(pill(idle)).toBeUndefined();
    expect(idle.innerHTML).not.toContain('danger');
  } finally {
    await act(() => root.unmount());
    queryClient.clear();
    host.remove();
  }
});
