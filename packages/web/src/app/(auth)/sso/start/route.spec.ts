import { NextRequest, NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  post: vi.fn(),
  stored: undefined as string | undefined,
}));

vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) => name === 'cove_return_to' && mocks.stored !== undefined
      ? { value: mocks.stored }
      : undefined,
  }),
}));
vi.mock('@cove/shared', async (original) => ({
  ...(await original<typeof import('@cove/shared')>()),
  validDlabAuthorizeUrl: () => true,
}));
vi.mock('@/lib/dlab-sso', () => ({
  dlabEnabled: () => true,
  dlabCookieName: () => 'attempt',
  parseAttempt: () => null,
  newBinding: () => 'b'.repeat(64),
  dlabPost: mocks.post,
  dlabCookie: (value: string) => ({ name: 'attempt', value }),
  authResponse: (path: string) => NextResponse.redirect(new URL(path, 'https://cove.test')),
  dlabFailure: () => NextResponse.redirect('https://cove.test/sso/error'),
}));

import { GET } from './route';

const problem = '/academy/dlab-mapo/learn/exercises/7bf88619-159c-4a24-abee-211954ce1ab3';

beforeEach(() => {
  vi.resetAllMocks();
  mocks.stored = undefined;
  mocks.post.mockResolvedValue({ state: 'c'.repeat(64), authorizeUrl: 'https://os.dlab.test/authorize' });
});

describe('/sso/start', () => {
  it('asks DLab to return to the page named in its query', async () => {
    await GET(new NextRequest(`https://cove.test/sso/start?return_to=${encodeURIComponent(problem)}`));
    expect(mocks.post).toHaveBeenCalledWith('transactions', expect.objectContaining({ returnTo: problem }));
  });

  it('falls back to the page a signed-out visit opened, without its query', async () => {
    mocks.stored = `${problem}?classId=c1`;
    await GET(new NextRequest('https://cove.test/sso/start'));
    expect(mocks.post).toHaveBeenCalledWith('transactions', expect.objectContaining({ returnTo: problem }));
  });

  it('asks for no return page when the stored one is outside an academy', async () => {
    mocks.stored = '/admin/academies';
    await GET(new NextRequest('https://cove.test/sso/start'));
    expect(mocks.post.mock.calls[0]![1]).not.toHaveProperty('returnTo');
  });

  it('asks for no return page when nothing is stored', async () => {
    await GET(new NextRequest('https://cove.test/sso/start'));
    expect(mocks.post.mock.calls[0]![1]).not.toHaveProperty('returnTo');
  });
});
