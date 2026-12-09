import { ORPCError } from '@orpc/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiError } from './api-errors';

const mocks = vi.hoisted(() => ({
  getAccount: vi.fn(),
  active: vi.fn(),
  getBySlug: vi.fn(),
  lobbyAcademy: vi.fn(),
  resolveSlug: vi.fn(),
  notFound: vi.fn(() => {
    throw new Error('NEXT_NOT_FOUND');
  }),
}));

vi.mock('next/headers', () => ({
  cookies: async () => ({ get: () => undefined }),
}));
vi.mock('next/navigation', () => ({
  notFound: mocks.notFound,
  redirect: vi.fn(),
  RedirectType: { replace: 'replace' },
}));
vi.mock('@/lib/orpc-server', () => ({
  getAccount: mocks.getAccount,
  createServerORPCClient: () => ({
    lobby: { academy: mocks.lobbyAcademy },
    platformAcademies: { resolveSlug: mocks.resolveSlug },
    platformSupport: { active: mocks.active },
  }),
  createPlatformServerORPCClient: () => ({
    platformAcademies: { getBySlug: mocks.getBySlug },
  }),
}));

import { requireAcademyOrLobbyRoute } from './academy-route';

const manager = {
  user: {
    memberships: [{
      status: 'ACTIVE',
      role: 'MANAGER',
      roles: ['MANAGER'],
      academy: { id: 'academy-1', slug: 'mapo' },
    }],
  },
};

describe('the academy guard when the account check fails', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // Nothing else answers for this reader: no grant, not an operator, not
    // an applicant, and the slug is current.
    mocks.active.mockResolvedValue(null);
    mocks.getBySlug.mockRejectedValue(
      new ORPCError('PERMISSION_DENIED', { status: 403 }),
    );
    mocks.lobbyAcademy.mockRejectedValue(
      new ORPCError('ACADEMY_NOT_FOUND', { status: 404 }),
    );
    mocks.resolveSlug.mockResolvedValue({ slug: 'mapo' });
  });

  it('admits a member', async () => {
    mocks.getAccount.mockResolvedValue(manager);

    await expect(requireAcademyOrLobbyRoute('mapo')).resolves.toMatchObject({
      academyId: 'academy-1',
      via: 'membership',
      role: 'MANAGER',
    });
  });

  it('does not call a rate-limited check a missing page', async () => {
    const limited = new ORPCError('RATE_LIMITED', { status: 429 });
    mocks.getAccount.mockRejectedValue(limited);

    await expect(requireAcademyOrLobbyRoute('mapo')).rejects.toBe(limited);
    expect(mocks.notFound).not.toHaveBeenCalled();
  });

  it('does not call an unreachable API a missing page', async () => {
    const outage = new TypeError('fetch failed');
    mocks.getAccount.mockRejectedValue(outage);

    await expect(requireAcademyOrLobbyRoute('mapo')).rejects.toBe(outage);
    expect(mocks.notFound).not.toHaveBeenCalled();
  });

  it('still answers 404 to somebody signed out', async () => {
    mocks.getAccount.mockRejectedValue(
      new ApiError('No authenticated session', 401, [], 'AUTHENTICATION_REQUIRED'),
    );

    await expect(requireAcademyOrLobbyRoute('mapo')).rejects.toThrow('NEXT_NOT_FOUND');
  });

  it('still answers 404 to a suspended account', async () => {
    mocks.getAccount.mockRejectedValue(
      new ORPCError('USER_SUSPENDED', { status: 403 }),
    );

    await expect(requireAcademyOrLobbyRoute('mapo')).rejects.toThrow('NEXT_NOT_FOUND');
  });
});
