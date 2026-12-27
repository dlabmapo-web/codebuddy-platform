import { useLayoutEffect, useState } from 'react';

/**
 * Whether data a server render read for this page may seed the client cache.
 *
 * Each server read carries a fresh token. The first client render that sees it
 * may use the data instead of repeating the request; a later one (the router
 * replaying an older payload on back/forward navigation) may not, and reads as
 * it always did. On the server every token is new, so nothing is retained.
 */
const claimed = new Set<string>();

export function claimServerRead(token: string | undefined): boolean {
  if (!token) return false;
  if (typeof window === 'undefined') return true;
  if (claimed.has(token)) return false;
  claimed.add(token);
  return true;
}

/**
 * A suspended navigation may render a lesson twice before showing it once.
 * Consume its token on commit so a discarded render cannot force another
 * permission read and a second download under a different signed URL.
 */
export function useLessonServerRead<T extends { token: string }>(initial?: T | null): T | undefined {
  const [seed] = useState(() => initial?.token && !claimed.has(initial.token) ? initial : undefined);
  useLayoutEffect(() => {
    if (seed) claimed.add(seed.token);
  }, [seed]);
  return seed;
}

/** How long a just-read server value counts as current before the client's
 * usual refetch rules apply again. */
export const SERVER_READ_FRESH_MS = 5_000;
