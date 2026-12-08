import { createServerClient } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';

import { academyLocaleHeaders } from '@/i18n/server/academy-locale-header';
import { publicConfig } from '@/lib/config';

export async function updateSupabaseSession(request: NextRequest, academySlug: string | null) {
  const next = () => NextResponse.next({ request: { headers: academyLocaleHeaders(request.headers, academySlug) } });
  let response = next();
  const supabase = createServerClient(
    publicConfig.supabaseUrl,
    publicConfig.supabasePublishableKey,
    {
      cookies: {
        getAll: () => request.cookies.getAll(),
        setAll: (cookiesToSet, headers) => {
          cookiesToSet.forEach(({ name, value }) => {
            request.cookies.set(name, value);
          });
          response = next();
          cookiesToSet.forEach(({ name, value, options }) => {
            response.cookies.set(name, value, options);
          });
          for (const [name, value] of Object.entries(headers)) {
            response.headers.set(name, value);
          }
        },
      },
    },
  );

  await supabase.auth.getClaims();
  return response;
}
