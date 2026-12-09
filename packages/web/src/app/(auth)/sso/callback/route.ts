import { cookies } from 'next/headers';
import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { safeDlabReturnTo, DLAB_ADMIN_DESTINATION } from '@cove/shared';
import { dlabEnabled, dlabCookieName, parseAttempt, dlabPost, dlabFailure, dlabCookie, authResponse, clearDlabContext, studentRestorationCookieName } from '@/lib/dlab-sso';
import { createClient } from '@/lib/supabase/server';
import { createServerORPCClient } from '@/lib/orpc-server';
import { routes } from '@/lib/routes';
import { academyEntryPath } from '@/lib/academy-entry';
import { RETURN_COOKIE, expiredCookie, returnCookie, signInViaDlabCookie } from '@/lib/session/return-cookie';
import { pathnameOf, resumeTarget } from '@/lib/session/resume-path';

export async function GET(request: NextRequest) {
  let issuedSession = false;
  const supabase = await createClient();
  try {
    if (!dlabEnabled()) return dlabFailure();
    const jar = await cookies();
    const attempt = parseAttempt(jar.get(dlabCookieName())?.value);
    const params = request.nextUrl.searchParams;
    if (!attempt || params.getAll('state').length !== 1 || params.get('state') !== attempt.state || params.getAll('code').length > 1 || params.getAll('error').length > 1) return dlabFailure();
    const bridge = z.object({ tokenHash: z.string().min(1).max(2048), authUserId: z.uuid(), ticket: z.string().regex(/^[a-f0-9]{64}$/) }).parse(await dlabPost<unknown>('complete', { binding: attempt.binding, state: attempt.state, ...(params.has('code') ? { code: params.get('code') } : {}), ...(params.has('error') ? { error: params.get('error') } : {}) }));
    const { data, error } = await supabase.auth.verifyOtp({ token_hash: bridge.tokenHash, type: 'email' });
    issuedSession = Boolean(data.session);
    if (error || !data.session || data.session.user.id !== bridge.authUserId) throw new Error('Invalid session');
    const activated = z.object({
      destination: z.string(),
      requiresStudentSession: z.boolean(),
      studentRestoration: z.enum(['classes_unavailable', 'history_missing']).optional(),
    }).parse(await dlabPost<unknown>('activate', { binding: attempt.binding, ticket: bridge.ticket }, data.session.access_token));
    const adminDestination = activated.destination === DLAB_ADMIN_DESTINATION;
    const destination = adminDestination ? DLAB_ADMIN_DESTINATION : safeDlabReturnTo(activated.destination);
    if (!destination) throw new Error('Invalid destination');
    if (adminDestination && activated.requiresStudentSession) throw new Error('Invalid admin session');
    const client = createServerORPCClient(data.session.access_token);
    const account = await client.auth.me({});
    const target = account.user.memberships.find(m => {
      const root = routes.academy(m.academy.slug);
      return m.status === 'ACTIVE' && (destination === root || destination.startsWith(root + '/'));
    });
    if (account.user.authUserId !== bridge.authUserId) throw new Error('Invalid session identity');
    if (adminDestination) {
      if (account.user.platformRole !== 'ADMIN') throw new Error('Invalid admin session');
    } else if (!target || account.user.platformRole === 'ADMIN' || (target.role === 'STUDENT') !== activated.requiresStudentSession) throw new Error('Invalid academy session');
    // The page a signed-out visit opened, with the query DLab's return path
    // cannot carry, when DLab approved that same page.
    const stored = resumeTarget(jar.get(RETURN_COOKIE)?.value);
    const restored = stored && !adminDestination && stored !== destination && pathnameOf(stored) === destination
      ? stored
      : null;
    await clearDlabContext();
    // Keep explicit lesson/class deep links; only replace the academy root.
    const response = authResponse(restored ?? (target && destination === routes.academy(target.academy.slug)
      ? academyEntryPath(target.academy.slug, target.role)
      : destination));
    response.cookies.set({ ...dlabCookie(''), maxAge: 0 });
    response.cookies.set(expiredCookie(returnCookie('')));
    // An ended session in this browser goes back through DLab OS by itself.
    response.cookies.set(signInViaDlabCookie());
    if (target) {
      const notice = target.role === 'STUDENT' ? activated.studentRestoration : undefined;
      response.cookies.set({
        ...dlabCookie(notice ?? ''),
        name: studentRestorationCookieName,
        path: routes.academy(target.academy.slug),
        maxAge: notice ? 90 : 0,
      });
    }
    return response;
  } catch {
    if (issuedSession) await supabase.auth.signOut({ scope: 'local' }).catch(() => undefined);
    return dlabFailure();
  }
}
