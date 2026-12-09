import { NextResponse, type NextRequest } from 'next/server';

import { academyLocaleHeaders, academyLocaleSlug } from '@/i18n/server/academy-locale-header';
import { withRequestPath } from '@/lib/session/request-path';
import { updateSupabaseSession } from '@/lib/supabase/proxy';
import { SESSION_RENEWAL_HEADER } from '@/lib/supabase/session-state';

export async function proxy(req: NextRequest) {
  const pathname = req.nextUrl.pathname;
  if (sessionRoute(pathname)) return updateSupabaseSession(req, academyLocaleSlug(pathname));
  // Unscoped surfaces don't need a session lookup just to discard a locale hint.
  const headers = withRequestPath(academyLocaleHeaders(req.headers, null), null);
  // Only the proxy says a renewal went unanswered (see SESSION_RENEWAL_HEADER).
  headers.delete(SESSION_RENEWAL_HEADER);
  return NextResponse.next({ request: { headers } });
}

function sessionRoute(pathname: string): boolean {
  return /^\/(?:login|signup|forgot-password|reset-password|welcome|pending|account)?\/?$/.test(pathname) ||
    /^\/(?:invite|auth|sso|academy|admin|studio)(?:\/|$)/.test(pathname);
}

export const config = {
  matcher: [
    '/',
    '/login',
    '/signup',
    '/forgot-password',
    '/reset-password',
    '/welcome',
    '/pending',
    '/invite/:path*',
    '/account',
    '/auth/:path*',
    '/sso/:path*',
    '/academy/:path*',
    '/admin/:path*',
    '/studio/:path*',
    // Match an inbound hint even on an unscoped page so it can be removed.
    { source: '/:path*', has: [{ type: 'header', key: 'x-cove-studio-academy' }] },
    // Likewise a client-supplied page path, which decides where sign-in returns.
    { source: '/:path*', has: [{ type: 'header', key: 'x-cove-path' }] },
    // And a client-supplied renewal note, which would skip this request's renewal.
    { source: '/:path*', has: [{ type: 'header', key: 'x-cove-session-renewal' }] },
  ],
};
