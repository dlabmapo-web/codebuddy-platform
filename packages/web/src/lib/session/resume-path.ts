import type { AuthMeResponse } from '@cove/shared';

// Older versions saved the return path when they signed a student out.
export const SESSION_RETURN_KEY = 'cove:session-return';

/** Where every "sign in again" starts; see `app/(auth)/auth/resume/route.ts`. */
export const RESUME_ROUTE = '/auth/resume';

/**
 * A same-origin path, or null.
 *
 * The query is dropped unless `keepQuery` asks for it. `ResumePrompt` reads a
 * value any script on the origin could have written, so it keeps only the
 * route; the resume cookie is HttpOnly and keeps the query, so a page opened
 * with `?classId=` reopens on that class.
 */
export function safeReturnPath(
  path: string,
  { keepQuery = false }: { keepQuery?: boolean } = {},
): string | null {
  if (!path.startsWith('/') || path.startsWith('//')) return null;
  // Browsers normalize backslashes to slashes and strip URL control
  // characters, which could turn an apparently local path into an origin.
  if (/[\\\u0000- \u007f]/.test(path)) return null;
  const [withQuery = ''] = path.split('#');
  const [pathname = ''] = withQuery.split('?');
  if (!keepQuery) return pathname && pathname.length <= 512 ? pathname : null;
  return pathname && withQuery.length <= 1024 ? withQuery : null;
}

/**
 * The pages a signed-out visitor is sent to sign in for and brought back to.
 *
 * Everything else either needs no session or is part of signing in.
 */
const resumablePath =
  /^\/(?:academy\/[a-z0-9]+(?:-[a-z0-9]+)*|admin|account|studio\/academies\/[^/?]+)(?:[/?]|$)/;

export function isResumablePath(path: string): boolean {
  return resumablePath.test(path);
}

/** A validated return target with its query, or null. */
export function resumeTarget(path: string | null | undefined): string | null {
  if (!path) return null;
  const safe = safeReturnPath(path, { keepQuery: true });
  return safe && isResumablePath(safe) ? safe : null;
}

/** The address that signs this browser in again and comes back to `path`. */
export function resumeHref(path: string | null | undefined): string {
  const target = resumeTarget(path);
  return target
    ? `${RESUME_ROUTE}?to=${encodeURIComponent(target)}`
    : RESUME_ROUTE;
}

/**
 * Whether the browser is loading an address as a page.
 *
 * Fetch Metadata where the browser sends it; otherwise the absence of Next's
 * router header, which every router fetch carries.
 */
export function isDocumentRequest(headers: Headers): boolean {
  const dest = headers.get('sec-fetch-dest');
  if (dest) return dest === 'document';
  return !headers.has('rsc');
}

export function pathnameOf(path: string): string {
  return path.split('?')[0] ?? path;
}

/**
 * Whether `account` may be sent straight to `path` after signing in.
 *
 * The return path was chosen by whoever opened the link, and the person who
 * signs in may be a different account. Landing them on an academy they do not
 * belong to would answer "Page not found" — exactly what this flow removes —
 * so a path outside their own access falls back to their usual home.
 */
export function returnPathAllowed(
  path: string,
  account: Pick<AuthMeResponse, 'user'>,
): boolean {
  const target = resumeTarget(path);
  if (!target) return false;
  const pathname = pathnameOf(target);
  const active = account.user.memberships.filter(
    (membership) => membership.status === 'ACTIVE',
  );

  const academy = /^\/academy\/([^/]+)/.exec(pathname);
  if (academy) {
    return active.some((membership) => membership.academy.slug === academy[1]);
  }
  const legacy = /^\/studio\/academies\/([^/]+)/.exec(pathname);
  if (legacy) {
    return active.some((membership) => membership.academy.id === legacy[1]);
  }
  if (pathname === '/admin' || pathname.startsWith('/admin/')) {
    return account.user.platformRole === 'ADMIN';
  }
  return pathname === '/account';
}
