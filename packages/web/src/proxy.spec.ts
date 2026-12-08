import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { refresh } = vi.hoisted(() => ({
  refresh: vi.fn(() => Promise.resolve(new Response(null, { status: 204 }))),
}));

vi.mock('@/lib/supabase/proxy', () => ({
  updateSupabaseSession: refresh,
}));

import { config, proxy } from './proxy';

describe('Cove Studio proxy', () => {
  beforeEach(() => refresh.mockClear());

  it('covers every canonical authenticated route family', () => {
    expect(config.matcher).toEqual(expect.arrayContaining([
      '/',
      '/account',
      '/academy/:path*',
      '/admin/:path*',
      '/welcome',
      '/pending',
      '/invite/:path*',
      '/auth/:path*',
      '/studio/:path*',
    ]));
  });

  it.each([
    '/',
    '/account',
    '/academy/cove-seoul/classes',
    '/admin/academies',
    '/welcome',
    '/pending',
    '/invite/token',
    '/auth/callback',
    '/studio/academies/legacy-id/content/courses',
  ])('refreshes the Supabase session for %s', async (pathname) => {
    const request = new NextRequest(`https://studio.example.test${pathname}`);
    await proxy(request);
    expect(refresh).toHaveBeenCalledWith(request, pathname.startsWith('/academy/') ? 'cove-seoul' : null);
  });

  it('does not trust a locale hint on an unscoped route or run an auth refresh there', async () => {
    const request = new NextRequest('https://studio.example.test/turtle', {
      headers: { 'x-cove-studio-academy': 'dlab-mapo', cookie: 'i18next=en' },
    });
    const response = await proxy(request);
    expect(refresh).not.toHaveBeenCalled();
    expect(response.headers.get('x-middleware-request-x-cove-studio-academy')).toBeNull();
    expect(response.headers.get('x-middleware-request-cookie')).toBe('i18next=en');
  });
});
