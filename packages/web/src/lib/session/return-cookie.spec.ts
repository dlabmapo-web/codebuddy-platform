import { parseSetCookie, stringifyCookie, type ResponseCookie } from 'next/dist/compiled/@edge-runtime/cookies';
import { NextResponse } from 'next/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/headers', () => ({ cookies: vi.fn() }));

import { RETURN_COOKIE, expiredCookie, returnCookie } from './return-cookie';

/**
 * A route handler's Set-Cookie header after Next reads it back and writes it
 * again, as the production server did for `/sso/callback` (seen on the
 * isolated harness, 2026-12-09).
 */
function rewritten(set: ResponseCookie) {
  const response = new NextResponse(null);
  response.cookies.set(set);
  return stringifyCookie(parseSetCookie(response.headers.get('set-cookie')!)!);
}

describe('expiredCookie', () => {
  it('still deletes the cookie after Next rewrites the header', () => {
    const header = rewritten(expiredCookie(returnCookie('')));
    expect(header).toContain(`${RETURN_COOKIE}=;`);
    expect(header).toContain('Path=/');
    expect(header).toContain('Expires=Thu, 01 Jan 1970 00:00:00 GMT');
  });

  it('is needed: Max-Age=0 alone comes back as an empty session cookie', () => {
    const header = rewritten({ ...returnCookie(''), maxAge: 0 });
    expect(header).toContain(`${RETURN_COOKIE}=;`);
    expect(header).not.toMatch(/Max-Age|Expires/);
  });
});
