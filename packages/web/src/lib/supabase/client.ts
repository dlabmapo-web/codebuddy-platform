import { createBrowserClient } from '@supabase/ssr';

import { ApiError } from '@/lib/api-errors';
import { publicConfig } from '@/lib/config';
import { isAuthSessionGone, renewalSafeFetch } from '@/lib/supabase/session-state';

export function createClient() {
  return createBrowserClient(
    publicConfig.supabaseUrl,
    publicConfig.supabasePublishableKey,
    {
      // A rate-limited or failed session renewal is retried, never read as a sign-out.
      global: { fetch: renewalSafeFetch },
      realtime: { params: { eventsPerSecond: 20 } },
    },
  );
}

/**
 * This browser's access token for a call to the API, or null when nobody is
 * signed in.
 *
 * Throws a 503 when Supabase could not answer while renewing the session.
 * Calling the API without the token would have it answer "authentication
 * required", which every page reads as an ended session: an open page —
 * a watched exercise, an upload — would leave for sign-in over a passing
 * outage. The 503 is a failure the page retries; the next call renews again.
 */
export async function browserAccessToken(): Promise<string | null> {
  const { data, error } = await createClient().auth.getSession();
  if (data.session?.access_token) return data.session.access_token;
  if (error && !isAuthSessionGone(error)) {
    throw new ApiError('The session could not be renewed', 503);
  }
  return null;
}

// Kept while v1 realtime code is migrated to the v2 naming convention.
export const supabaseBrowser = createClient;
