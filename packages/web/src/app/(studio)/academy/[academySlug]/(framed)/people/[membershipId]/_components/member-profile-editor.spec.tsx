// @vitest-environment happy-dom
import { ORPCError } from '@orpc/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { MemberProfileEditor } from './member-profile-editor';

const getForManager = vi.hoisted(() => vi.fn());
vi.mock('@/lib/orpc', () => ({ orpc: { academyProfile: { getForManager } } }));
vi.mock('@/components/studio/profile/my-page/upload-image', () => ({ uploadProfileImage: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock('@/components/studio/academy-route-provider', () => ({ useAcademySlug: () => 'cove' }));
vi.mock('@/i18n', () => ({ useLayoutTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('@/i18n/client/use-error-text', () => ({
  useErrorText: () => (_error: unknown, fallback: string) => fallback,
}));
vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);

let host: HTMLElement;
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  getForManager.mockReset();
});
afterEach(async () => {
  await act(() => root.unmount());
  host.remove();
});

async function open(error: unknown) {
  getForManager.mockRejectedValue(error);
  await act(async () => {
    root.render(
      <QueryClientProvider client={new QueryClient()}>
        <MemberProfileEditor academyId="a" canManagePassword canManageRoles initialProfile={null} membershipId="m" />
      </QueryClientProvider>,
    );
  });
  await vi.waitFor(() => expect(host.querySelector('[role="alert"]')).not.toBeNull());
}

it('blames permissions only when the server refused', async () => {
  await open(new ORPCError('FORBIDDEN', { status: 403 }));
  expect(host.textContent).toContain('manager.not_allowed');
  expect(host.querySelector('button')).toBeNull();
});

it('says a fault is a fault, and asks again on request', async () => {
  await open(new ORPCError('INTERNAL_SERVER_ERROR', { status: 500 }));
  expect(host.textContent).toContain('manager.load_failed');
  expect(host.textContent).not.toContain('manager.not_allowed');
  await act(async () => host.querySelector('button')!.click());
  expect(getForManager).toHaveBeenCalledTimes(2);
});
