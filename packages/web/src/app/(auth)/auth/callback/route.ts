import { NextResponse, type NextRequest } from 'next/server';
import { cookies } from 'next/headers';

import { authDestination } from '@/lib/academy-access-state';
import { publicConfig } from '@/lib/config';
import { createServerORPCClient } from '@/lib/orpc-server';
import {
  SIGN_IN_VIA_COOKIE,
  consumeReturnPath,
} from '@/lib/session/return-cookie';
import { createClient } from '@/lib/supabase/server';

// Redirects resolve against the public site URL, never `request.url`. The
// standalone server binds 0.0.0.0:3000, so behind Caddy `request.url` is the
// container's internal address and every redirect would send the browser to
// http://0.0.0.0:3000/... Only dev, where the two coincide, hides this.
export async function GET(request: NextRequest) {
  // A visitor who closed the provider's consent screen comes back with an
  // error and no code. That is a choice they made, not a fault in Cove, and
  // answering it with "sign-in could not be completed" told them something had
  // gone wrong when nothing had.
  const providerError = request.nextUrl.searchParams.get('error');
  if (providerError) {
    return NextResponse.redirect(
      new URL(
        providerError === 'access_denied' ? '/login' : '/login?error=callback',
        publicConfig.siteUrl,
      ),
    );
  }

  const code = request.nextUrl.searchParams.get('code');
  if (!code) return NextResponse.redirect(new URL('/login?error=callback', publicConfig.siteUrl));

  const supabase = await createClient();
  const { data, error } = await supabase.auth.exchangeCodeForSession(code);
  if (error || !data.session) {
    return NextResponse.redirect(new URL('/login?error=callback', publicConfig.siteUrl));
  }

  const cookieStore = await cookies();
  // A provider sign-in: an ended session later comes back to the login form.
  if (cookieStore.has(SIGN_IN_VIA_COOKIE)) cookieStore.delete(SIGN_IN_VIA_COOKIE);
  if (cookieStore.has('cove_invitation')) {
    cookieStore.delete('cove_oauth_intent');
    return NextResponse.redirect(new URL('/invite', publicConfig.siteUrl));
  }

  const intentToken = cookieStore.get('cove_oauth_intent')?.value;
  try {
    const account = await createServerORPCClient(data.session.access_token)
      .auth.completeOAuthOnboarding({
        ...(intentToken ? { intentToken } : {}),
      });
    cookieStore.delete('cove_oauth_intent');

    // A username comes first; then the page a signed-out visit opened, when
    // this account may see it.
    const destination = account.user.username
      ? (await consumeReturnPath(account)) ?? authDestination(account)
      : authDestination(account);
    return NextResponse.redirect(new URL(destination, publicConfig.siteUrl));
  } catch (completionError) {
    cookieStore.delete('cove_oauth_intent');
    // Clear the provider-only session before signup so auth.me cannot
    // bootstrap an account before the visitor selects their academy. Only this
    // browser's: the default global scope would end the account's sessions
    // everywhere else as well.
    await supabase.auth.signOut({ scope: 'local' });
    const code = getErrorCode(completionError);
    if (code === 'OAUTH_ONBOARDING_INTENT_REQUIRED') {
      // Raised from the no-existing-user branch: authenticated by a provider,
      // with no Cove account. Its own reason, because "choose an academy
      // first" describes the expired-intent case and misdescribes this one.
      return NextResponse.redirect(
        new URL(
          '/signup?kind=staff',
          publicConfig.siteUrl,
        ),
      );
    }
    if (code === 'OAUTH_ONBOARDING_INTENT_EXPIRED') {
      return NextResponse.redirect(
        new URL('/signup?error=academy-required', publicConfig.siteUrl),
      );
    }
    if (code === 'IDENTITY_LINK_CONFLICT') {
      return NextResponse.redirect(
        new URL('/login?error=identity-conflict', publicConfig.siteUrl),
      );
    }
    return NextResponse.redirect(new URL('/signup?error=oauth', publicConfig.siteUrl));
  }
}

function getErrorCode(error: unknown): string | null {
  if (typeof error !== 'object' || error === null || !('code' in error)) {
    return null;
  }
  return typeof error.code === 'string' ? error.code : null;
}
