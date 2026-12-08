import { NextResponse, type NextRequest } from 'next/server';

import { academyLocaleHeaders, academyLocaleSlug } from '@/i18n/server/academy-locale-header';
import { updateSupabaseSession } from '@/lib/supabase/proxy';

export async function proxy(req: NextRequest) {
  const pathname = req.nextUrl.pathname;
  if (sessionRoute(pathname)) return updateSupabaseSession(req, academyLocaleSlug(pathname));
  // Unscoped surfaces don't need a session lookup just to discard a locale hint.
  return NextResponse.next({ request: { headers: academyLocaleHeaders(req.headers, null) } });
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
  ],
};
