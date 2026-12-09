import { createORPCClient } from '@orpc/client';
import { RPCLink } from '@orpc/client/fetch';
import type { ContractRouterClient } from '@orpc/contract';
import type { AppContract, AuthMeResponse } from '@cove/shared';
import { cookies } from 'next/headers';
import { cache } from 'react';

import { ApiError } from '@/lib/api-errors';
import { publicConfig } from '@/lib/config';
import { createClient } from '@/lib/supabase/server';

export function createServerORPCClient(
  accessToken?: string,
  forwardedClientAddress?: string,
  forwardViewRole = true,
): ContractRouterClient<AppContract> {
  const link = new RPCLink({
    // Server renders can call the API on the private container network. Keep
    // this runtime-only setting out of publicConfig and browser bundles.
    url: process.env.INTERNAL_API_RPC_URL?.trim() || publicConfig.apiUrl,
    headers: async () => {
      const headers: Record<string, string> = {};
      if (accessToken) {
        headers.Authorization = `Bearer ${accessToken}`;
      } else {
        const { data } = await (await createClient()).auth.getSession();
        if (data.session?.access_token) {
          headers.Authorization = `Bearer ${data.session.access_token}`;
        }
      }
      // Which academy role a platform operator is viewing as. Console-owned
      // administration opts out below; academy-owned diagnostic routes keep
      // forwarding it so server render and browser refetch agree.
      if (forwardViewRole) {
        const viewRole = (await cookies()).get('cove_view_role')?.value;
        if (viewRole) headers['X-Cove-View-Role'] = viewRole;
      }

      const bffSecret = process.env.BFF_SHARED_SECRET;
      if (bffSecret) {
        headers['X-Cove-Bff-Secret'] = bffSecret;
        if (forwardedClientAddress) {
          headers['X-Cove-Client-Ip'] = forwardedClientAddress;
        }
      }
      return headers;
    },
  });
  return createORPCClient(link);
}

/**
 * The console's API client.
 *
 * Console-owned academy editors use the platform Manager permission set and
 * must be independent of a role-view cookie left by an earlier diagnostic.
 */
export function createPlatformServerORPCClient(): ContractRouterClient<AppContract> {
  return createServerORPCClient(undefined, undefined, false);
}

/**
 * The signed-in account, fetched once per request.
 *
 * `auth.me` is the most-called endpoint in the app and, before this, only one
 * of its callers was memoised. Rendering a single studio page asked for the
 * same account three times over three separate round trips — the academy
 * layout, the page, and the shell each fetching it — mostly in sequence, on the
 * critical path of every navigation. `cache` collapses them: the first caller
 * in a request pays, every later one gets the same promise.
 *
 * The session token is read here and handed to the client, rather than left
 * for the link to resolve lazily. A layout and a page render in parallel, and
 * resolving the token inside the link can lose the request context — which
 * fails *open*, sending an unauthenticated call that answers as though nobody
 * were signed in. The academy layout worked around that locally; this is the
 * same fix in the one place every caller shares.
 *
 * Throws when there is no session, so a caller that treats an unreadable
 * account as signed-out keeps its existing `try`/`catch` or `.catch(() => null)`.
 * That error carries `AUTHENTICATION_REQUIRED`, the code the API gives a
 * request without a token, so a caller that must tell "signed out" from "the
 * check failed" can ask `isExplicitAccessDeniedError` about either.
 */
/**
 * An academy's feature switches, fetched once per request.
 *
 * The studio frame reads them to draw its navigation, and the settings pages
 * read them again for their own decisions; within one render that was the
 * same API call twice. A failure reaches every caller, each of which keeps
 * its own fallback.
 */
export const getAcademyFeatures = cache((academyId: string) =>
  createServerORPCClient().academyFeatures.list({ academyId }),
);

export const getAccount = cache(async (): Promise<AuthMeResponse> => {
  const { data } = await (await createClient()).auth.getSession();
  if (!data.session) {
    throw new ApiError('No authenticated session', 401, [], 'AUTHENTICATION_REQUIRED');
  }
  return createServerORPCClient(data.session.access_token).auth.me({});
});
