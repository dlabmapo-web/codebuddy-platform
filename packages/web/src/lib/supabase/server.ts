import { createServerClient } from '@supabase/ssr';
import { cookies } from 'next/headers';

import { publicConfig } from '@/lib/config';
import { deferredRenewalFetch, renewalSafeFetch } from '@/lib/supabase/session-state';

export async function createClient() {
  const cookieStore = await cookies();

  return createServerClient(
    publicConfig.supabaseUrl,
    publicConfig.supabasePublishableKey,
    {
      global: { fetch: renewalSafeFetch },
      cookies: {
        getAll: () => cookieStore.getAll(),
        setAll: (cookiesToSet) => {
          try {
            cookiesToSet.forEach(({ name, value, options }) => {
              cookieStore.set(name, value, options);
            });
          } catch {
            // Server Components cannot write cookies. Proxy refreshes them.
          }
        },
      },
    },
  );
}

/**
 * This request's session as the browser sent it, never renewed.
 *
 * For a request whose renewal the proxy could not get answered: a still-valid
 * access token is returned as it is, and an expired one reads as no session
 * with a "not over" error. It writes no cookies, so it cannot delete a session
 * over a renewal it never sent. Use it only to read the access token; signing
 * out goes through `createClient`.
 */
export async function createSessionReader() {
  const cookieStore = await cookies();
  return createServerClient(
    publicConfig.supabaseUrl,
    publicConfig.supabasePublishableKey,
    {
      global: { fetch: deferredRenewalFetch },
      cookies: { getAll: () => cookieStore.getAll(), setAll: () => {} },
    },
  );
}
