import { safeDlabReturnTo, validDlabAuthorizeUrl } from '@cove/shared';
import { cookies } from 'next/headers';
import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { dlabEnabled, dlabCookieName, parseAttempt, newBinding, dlabPost, dlabFailure, dlabCookie, authResponse } from '@/lib/dlab-sso';
import { RETURN_COOKIE } from '@/lib/session/return-cookie';
import { pathnameOf, resumeTarget } from '@/lib/session/resume-path';

export async function GET(request: NextRequest) {
  try {
    if (!dlabEnabled()) return dlabFailure();
    const jar = await cookies();
    const previous = parseAttempt(jar.get(dlabCookieName())?.value);
    const binding = previous?.binding ?? newBinding();
    const requested = request.nextUrl.searchParams.getAll('return_to');
    // The DLab button on the login page carries no return path. A visitor sent
    // there after their session ended still has the page they opened stored;
    // DLab's return path takes only an academy page, without its query.
    const stored = resumeTarget(jar.get(RETURN_COOKIE)?.value);
    const storedReturn = stored ? safeDlabReturnTo(pathnameOf(stored)) : null;
    const returnTo = requested.length > 0 ? requested : storedReturn ? [storedReturn] : [];
    const result = await dlabPost<unknown>('transactions', { binding, ...(previous ? { previousState: previous.state } : {}), ...(returnTo.length === 1 ? { returnTo: returnTo[0] } : {}) });
    const data = z.object({ state: z.string().regex(/^[a-f0-9]{64}$/), authorizeUrl: z.url() }).parse(result);
    if (!validDlabAuthorizeUrl(data.authorizeUrl)) return dlabFailure();
    const response = authResponse(data.authorizeUrl);
    response.cookies.set(dlabCookie(`${binding}.${data.state}`));
    return response;
  } catch { return dlabFailure(); }
}
