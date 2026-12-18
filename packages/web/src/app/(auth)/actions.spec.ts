import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  config: {
    siteUrl: 'http://localhost:3000',
    googleAuthEnabled: true,
    turnstileSiteKey: 'test-site-key' as string | null,
  },
  resolveSignInEmail: vi.fn(),
  checkUsernameAvailable: vi.fn(),
  beginStudentSession: vi.fn(),
  bootstrap: vi.fn(),
  redirect: vi.fn(),
  signInWithPassword: vi.fn(),
  signOut: vi.fn(),
  signInWithOAuth: vi.fn(),
  signUp: vi.fn(),
  signUpStudent: vi.fn(),
  jar: new Map<string, string>(),
}));

vi.mock('next/headers', () => ({
  cookies: () => Promise.resolve({
    delete: (name: string) => mocks.jar.delete(name),
    get: (name: string) => mocks.jar.has(name) ? { name, value: mocks.jar.get(name) } : undefined,
    has: (name: string) => mocks.jar.has(name),
    set: (name: string, value: string) => mocks.jar.set(name, value),
  }),
}));

vi.mock('next/navigation', () => ({
  redirect: mocks.redirect,
  RedirectType: { replace: 'replace' },
}));

vi.mock('@/lib/config', () => ({ publicConfig: mocks.config }));

vi.mock('@/lib/orpc-server', () => ({
  createServerORPCClient: () => ({
    auth: {
      bootstrap: mocks.bootstrap,
      checkUsernameAvailable: mocks.checkUsernameAvailable,
      resolveSignInEmail: mocks.resolveSignInEmail,
      signUpStudent: mocks.signUpStudent,
    },
    studentSession: { begin: mocks.beginStudentSession },
  }),
}));

vi.mock('@/lib/supabase/server', () => ({
  createClient: () => Promise.resolve({
    auth: {
      signInWithPassword: mocks.signInWithPassword,
      signOut: mocks.signOut,
      signInWithOAuth: mocks.signInWithOAuth,
      signUp: mocks.signUp,
    },
  }),
}));

vi.mock('@/i18n/server/get-server-translation', () => ({
  getServerTranslation: () => Promise.resolve({ t: (key: string) => key }),
}));

vi.mock('./_lib/client-address', () => ({
  clientAddress: () => Promise.resolve(undefined),
}));

import { ORPCError } from '@orpc/client';

import {
  loginAction,
  logoutAction,
  signupAction,
  startSocialAuthAction,
} from './actions';

function accountWith(memberships: Array<{ academy: { id: string; name: string; slug: string } }>) {
  return {
    user: {
      id: '30000000-0000-4000-8000-000000000001', authUserId: '40000000-0000-4000-8000-000000000001',
      email: 'minsu@example.com', username: 'minsu', displayName: 'Minsu', avatarUrl: null, imageUrl: null,
      emailIsPlaceholder: false, platformRole: 'USER', status: 'ACTIVE', applications: [],
      memberships: memberships.map(({ academy }) => ({ academy, role: 'STUDENT', roles: ['STUDENT'], status: 'ACTIVE', imageUrl: null })),
    },
  };
}

function formData(entries: Record<string, string>): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(entries)) data.append(key, value);
  return data;
}

const loginFields = {
  identifier: 'minsu01',
  password: 'a-valid-password',
};

/**
 * A staff signup, which is the path these tests exercise: it is the one that
 * carries an email and goes through the browser's own Supabase client. The
 * student path creates its identity through the API instead and is covered
 * separately below.
 */
const signupFields = {
  academyId: '10000000-0000-4000-8000-000000000001',
  kind: 'STAFF',
  displayName: 'Min Su',
  email: 'minsu@example.com',
  password: 'a-valid-password',
  passwordConfirm: 'a-valid-password',
  username: 'minsu01',
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.jar.clear();
  mocks.config.turnstileSiteKey = 'test-site-key';
  mocks.signOut.mockResolvedValue({ error: null });
  mocks.resolveSignInEmail.mockResolvedValue({ email: 'minsu@example.com' });
  mocks.checkUsernameAvailable.mockResolvedValue({ available: true });
  mocks.beginStudentSession.mockResolvedValue({});
  // An account with no academy yet: its landing really is the welcome page.
  mocks.bootstrap.mockResolvedValue(accountWith([]));
  mocks.signInWithPassword.mockResolvedValue({
    data: { session: null },
    error: { code: 'captcha_failed' },
  });
  mocks.signUp.mockResolvedValue({
    data: { session: null },
    error: { code: 'captcha_failed' },
  });
  mocks.signInWithOAuth.mockResolvedValue({ data: { url: null }, error: null });
});

describe('loginAction CAPTCHA', () => {
  it('rejects a missing token before resolving the username', async () => {
    await expect(loginAction({}, formData(loginFields))).resolves.toEqual({
      message: 'error.captcha_failed',
    });
    expect(mocks.resolveSignInEmail).not.toHaveBeenCalled();
    expect(mocks.signInWithPassword).not.toHaveBeenCalled();
  });

  it('forwards a trimmed token and maps a verifier rejection accurately', async () => {
    const result = await loginAction(
      {},
      formData({ ...loginFields, captchaToken: ' turnstile-token ' }),
    );

    expect(mocks.signInWithPassword).toHaveBeenCalledWith({
      email: 'minsu@example.com',
      password: loginFields.password,
      options: { captchaToken: 'turnstile-token' },
    });
    expect(result).toEqual({ message: 'error.captcha_failed' });
  });

  it('replaces the login history entry after successful authentication', async () => {
    mocks.signInWithPassword.mockResolvedValue({
      data: { session: { access_token: 'access-token' } },
      error: null,
    });

    await loginAction(
      {},
      formData({ ...loginFields, captchaToken: 'turnstile-token' }),
    );

    expect(mocks.redirect).toHaveBeenCalledWith('/welcome', 'replace');
  });
});

describe('signupAction CAPTCHA', () => {
  it('rejects a missing token before checking username availability', async () => {
    await expect(signupAction({}, formData(signupFields))).resolves.toEqual({
      message: 'error.captcha_failed',
    });
    expect(mocks.checkUsernameAvailable).not.toHaveBeenCalled();
    expect(mocks.signUp).not.toHaveBeenCalled();
  });

  it('forwards a trimmed token and maps a verifier rejection accurately', async () => {
    const result = await signupAction(
      {},
      formData({ ...signupFields, captchaToken: ' turnstile-token ' }),
    );

    expect(mocks.signUp).toHaveBeenCalledWith({
      email: signupFields.email,
      password: signupFields.password,
      options: {
        captchaToken: 'turnstile-token',
        data: {
          full_name: signupFields.displayName,
          requested_academy_id: signupFields.academyId,
          // The Student/Staff answer, carried onto the join request so the
          // lobby shows the right empty navigation while this person waits.
          requested_kind: 'STAFF',
          username: signupFields.username,
        },
        emailRedirectTo: 'http://localhost:3000/auth/callback',
      },
    });
    expect(result).toEqual({ message: 'error.captcha_failed' });
  });

  it('keeps CAPTCHA optional when the deployment has no site key', async () => {
    mocks.config.turnstileSiteKey = null;

    await signupAction({}, formData(signupFields));

    expect(mocks.signUp).toHaveBeenCalledWith(
      expect.objectContaining({
        options: expect.not.objectContaining({ captchaToken: expect.anything() }),
      }),
    );
  });

  it('replaces the signup history entry when signup creates a session', async () => {
    mocks.signUp.mockResolvedValue({
      data: { session: { access_token: 'access-token' } },
      error: null,
    });

    await signupAction(
      {},
      formData({ ...signupFields, captchaToken: 'turnstile-token' }),
    );

    expect(mocks.redirect).toHaveBeenCalledWith('/welcome', 'replace');
  });
});

describe('loginAction failure reporting', () => {
  const withCaptcha = { ...loginFields, captchaToken: 'turnstile-token' };

  // The trap this replaced: being told the password is wrong is an invitation
  // to type it again, which is the one action that extends a rate limit.
  it('names a rate limit instead of blaming the password', async () => {
    mocks.signInWithPassword.mockResolvedValue({
      data: { session: null },
      error: { code: 'over_request_rate_limit' },
    });

    await expect(loginAction({}, formData(withCaptcha))).resolves.toEqual({
      message: 'error.too_many_attempts',
    });
  });

  it('names a suspended account instead of sending it to a password reset', async () => {
    mocks.signInWithPassword.mockResolvedValue({
      data: { session: null },
      error: { code: 'user_banned' },
    });

    await expect(loginAction({}, formData(withCaptcha))).resolves.toEqual({
      message: 'error.account_suspended',
    });
  });

  it('names an unconfirmed address', async () => {
    mocks.signInWithPassword.mockResolvedValue({
      data: { session: null },
      error: { code: 'email_not_confirmed' },
    });

    await expect(loginAction({}, formData(withCaptcha))).resolves.toEqual({
      message: 'error.email_not_confirmed',
    });
  });

  it('reports a wrong password for a known username', async () => {
    mocks.signInWithPassword.mockResolvedValue({
      data: { session: null }, error: { code: 'invalid_credentials' },
    });
    await expect(loginAction({}, formData(withCaptcha))).resolves.toEqual({
      message: 'error.password_incorrect',
    });
  });

  it('reports an unknown username after provider verification', async () => {
    mocks.resolveSignInEmail.mockResolvedValue({ email: 'nobody@unresolved.invalid' });
    mocks.signInWithPassword.mockResolvedValue({
      data: { session: null }, error: { code: 'invalid_credentials' },
    });
    await expect(loginAction({}, formData(withCaptcha))).resolves.toEqual({
      message: 'error.username_not_found',
    });
    expect(mocks.signInWithPassword).toHaveBeenCalledWith(expect.objectContaining({
      options: { captchaToken: withCaptcha.captchaToken },
    }));
  });

  it('does not replace CAPTCHA errors with unknown-username errors', async () => {
    mocks.resolveSignInEmail.mockResolvedValue({ email: 'nobody@unresolved.invalid' });
    await expect(loginAction({}, formData(withCaptcha))).resolves.toEqual({
      message: 'error.captcha_failed',
    });
  });

  it.each([undefined, 'unexpected_failure'])('does not blame credentials for provider failure %s', async (code) => {
    mocks.signInWithPassword.mockResolvedValue({
      data: { session: null }, error: { code },
    });
    await expect(loginAction({}, formData(withCaptcha))).resolves.toEqual({
      message: 'error.sign_in_failed',
    });
  });

  it('keeps legacy email sign-in failures generic', async () => {
    mocks.signInWithPassword.mockResolvedValue({
      data: { session: null }, error: { code: 'invalid_credentials' },
    });
    await expect(loginAction({}, formData({ ...withCaptcha, identifier: 'person@example.com' }))).resolves.toEqual({
      message: 'error.credentials_rejected',
    });
  });

  it('lets the provider reject short login passwords instead of enforcing signup rules', async () => {
    mocks.signInWithPassword.mockResolvedValue({
      data: { session: null }, error: { code: 'invalid_credentials' },
    });
    await expect(loginAction({}, formData({ ...withCaptcha, password: 'wrong' }))).resolves.toEqual({
      message: 'error.password_incorrect',
    });
  });

  // The resolver runs before Supabase, and its own limit used to arrive as
  // "Sign in could not be completed. Try again." — advice that extends it.
  it('names a rate-limited username resolver instead of inviting a retry', async () => {
    mocks.resolveSignInEmail.mockRejectedValue(
      new ORPCError('TOO_MANY_REQUESTS', {
        status: 429,
        data: { code: 'RATE_LIMITED' },
      }),
    );

    await expect(loginAction({}, formData(withCaptcha))).resolves.toEqual({
      message: 'error.too_many_attempts',
    });
    expect(mocks.signInWithPassword).not.toHaveBeenCalled();
  });

  it('still reports an unreachable resolver as an outage', async () => {
    mocks.resolveSignInEmail.mockRejectedValue(new Error('ECONNREFUSED'));

    await expect(loginAction({}, formData(withCaptcha))).resolves.toEqual({
      message: 'error.sign_in_failed',
    });
  });

  it('signs in without an inactivity lease', async () => {
    mocks.signInWithPassword.mockResolvedValue({
      data: { session: { access_token: 'access-token' } },
      error: null,
    });

    await loginAction({}, formData(withCaptcha));
    expect(mocks.beginStudentSession).not.toHaveBeenCalled();

    expect(mocks.redirect).toHaveBeenCalledWith('/welcome', 'replace');
  });
});

describe('signupAction failure reporting', () => {
  const withCaptcha = { ...signupFields, captchaToken: 'turnstile-token' };

  it('names an address that already has an account', async () => {
    mocks.signUp.mockResolvedValue({
      data: { session: null, user: null },
      error: { code: 'user_already_exists' },
    });

    await expect(signupAction({}, formData(withCaptcha))).resolves.toEqual({
      message: 'error.email_taken',
    });
  });

  // The enumeration-protected answer: no error, no session, and a user with no
  // identities. Read as success it produced "check your email" for a message
  // Supabase never sends.
  it('names an address behind the decoy user Supabase returns', async () => {
    mocks.signUp.mockResolvedValue({
      data: { session: null, user: { identities: [] } },
      error: null,
    });

    await expect(signupAction({}, formData(withCaptcha))).resolves.toEqual({
      message: 'error.email_taken',
    });
  });

  it('still asks for verification when the account is genuinely new', async () => {
    mocks.signUp.mockResolvedValue({
      data: { session: null, user: { identities: [{ id: 'identity' }] } },
      error: null,
    });

    await expect(signupAction({}, formData(withCaptcha))).resolves.toEqual({
      success: true,
      message: 'error.signup_verify_email',
    });
  });

  it('separates a rejected password from an unexplained failure', async () => {
    mocks.signUp.mockResolvedValue({
      data: { session: null, user: null },
      error: { code: 'weak_password' },
    });

    await expect(signupAction({}, formData(withCaptcha))).resolves.toEqual({
      message: 'error.password_weak',
    });
  });

  it('reports a rate-limited username check as rate limiting', async () => {
    mocks.checkUsernameAvailable.mockRejectedValue(
      new ORPCError('TOO_MANY_REQUESTS', {
        status: 429,
        data: { code: 'RATE_LIMITED' },
      }),
    );

    await expect(signupAction({}, formData(withCaptcha))).resolves.toEqual({
      message: 'error.too_many_attempts',
    });
  });

  it('reports an unreachable username check as an outage, not a bad form', async () => {
    mocks.checkUsernameAvailable.mockRejectedValue(new Error('connect ECONNREFUSED'));

    await expect(signupAction({}, formData(withCaptcha))).resolves.toEqual({
      message: 'error.signup_unavailable',
    });
  });

  it('completes signup without an inactivity lease', async () => {
    mocks.signUp.mockResolvedValue({
      data: { session: { access_token: 'access-token' }, user: { identities: [{}] } },
      error: null,
    });

    await signupAction({}, formData(withCaptcha));
    expect(mocks.beginStudentSession).not.toHaveBeenCalled();

    expect(mocks.redirect).toHaveBeenCalledWith('/welcome', 'replace');
  });
});

describe('social authentication history', () => {
  it('refuses a direct Google action when the provider is disabled', async () => {
    mocks.config.googleAuthEnabled = false;
    try {
      await expect(startSocialAuthAction({ provider: 'google' })).resolves.toEqual({ message: 'error.social_unavailable' });
      expect(mocks.signInWithOAuth).not.toHaveBeenCalled();
    } finally { mocks.config.googleAuthEnabled = true; }
  });

  it('refuses disabled Naver before creating an intent or contacting the provider', async () => {
    await expect(startSocialAuthAction({ provider: 'custom:naver', academyId: signupFields.academyId }))
      .resolves.toEqual({ message: 'error.social_unavailable' });
    expect(mocks.signInWithOAuth).not.toHaveBeenCalled();
    expect(mocks.redirect).not.toHaveBeenCalled();
  });

  it('replaces the login or signup entry when leaving for the provider', async () => {
    mocks.signInWithOAuth.mockResolvedValue({
      data: { url: 'https://accounts.example.test/authorize' },
      error: null,
    });

    await startSocialAuthAction({ provider: 'google' });

    expect(mocks.redirect).toHaveBeenCalledWith(
      'https://accounts.example.test/authorize',
      'replace',
    );
  });
});

/**
 * The student half of signup: no email anywhere, and an identity the API
 * creates rather than the browser.
 */
describe('signupAction for a student', () => {
  const studentFields = {
    academyId: '10000000-0000-4000-8000-000000000001',
    kind: 'STUDENT',
    displayName: 'Min Su',
    password: 'a-valid-password',
    passwordConfirm: 'a-valid-password',
    username: 'minsu01',
    captchaToken: 'turnstile-token',
  };

  it('never asks Supabase directly and never sends an email field', async () => {
    mocks.signUpStudent.mockResolvedValue({ email: 's-abc@no-email.cove.invalid' });
    mocks.signInWithPassword.mockResolvedValue({
      data: { session: { access_token: 'token' } },
      error: null,
    });

    await signupAction({}, formData(studentFields));

    // The browser's own client would demand an address; the whole point of
    // the student path is that there is none to give it.
    expect(mocks.signUp).not.toHaveBeenCalled();
    expect(mocks.signUpStudent).toHaveBeenCalledWith(
      expect.objectContaining({
        username: 'minsu01',
        displayName: 'Min Su',
        academyId: studentFields.academyId,
        captchaToken: 'turnstile-token',
      }),
    );
    expect(mocks.signUpStudent.mock.calls[0]![0]).not.toHaveProperty('email');
  });

  it('sends a created student to login with a success notice and no automatic session', async () => {
    mocks.signUpStudent.mockResolvedValue({ email: 's-abc@no-email.cove.invalid' });
    await signupAction({}, formData(studentFields));
    expect(mocks.signInWithPassword).not.toHaveBeenCalled();
    expect(mocks.beginStudentSession).not.toHaveBeenCalled();
    expect(mocks.redirect).toHaveBeenCalledWith('/login?signup=success', 'replace');
  });

  it('reports a taken username without creating anything', async () => {
    mocks.signUpStudent.mockRejectedValue(
      new ORPCError('CONFLICT', { data: { code: 'USERNAME_TAKEN' } }),
    );

    await expect(signupAction({}, formData(studentFields))).resolves.toEqual({
      message: 'error.username_taken',
    });
    expect(mocks.signInWithPassword).not.toHaveBeenCalled();
  });


});

describe('signupAction password confirmation', () => {
  it('refuses a mismatch on the server, whatever the browser did', async () => {
    // A student cannot recover a password by email, so a mistyped one is an
    // account lost until a manager issues a new one.
    await expect(
      signupAction(
        {},
        formData({
          ...signupFields,
          passwordConfirm: 'a-different-password',
          captchaToken: 'turnstile-token',
        }),
      ),
    ).resolves.toEqual({ message: 'validation:password_mismatch' });
    expect(mocks.signUp).not.toHaveBeenCalled();
    expect(mocks.signUpStudent).not.toHaveBeenCalled();
  });
});

describe('logoutAction', () => {
  it('signs out immediately and replaces the current history entry', async () => {
    await logoutAction();
    expect(mocks.signOut).toHaveBeenCalledOnce();
    expect(mocks.redirect).toHaveBeenCalledWith('/login', 'replace');
  });

  it('ends only this browser\'s session, not the account\'s other sessions', async () => {
    await logoutAction();
    expect(mocks.signOut).toHaveBeenCalledWith({ scope: 'local' });
  });

  it('forgets how this browser signed in and where it was going', async () => {
    mocks.jar.set('cove_sign_in_via', 'dlab');
    mocks.jar.set('cove_return_to', '/academy/mapo/learn/courses');
    mocks.jar.set('cove_resume_attempt', 'abc');
    await logoutAction();
    expect([...mocks.jar.keys()]).toEqual([]);
  });

  it('does not report success or redirect when the provider rejects logout', async () => {
    const error = new Error('Sign-out failed');
    mocks.signOut.mockResolvedValue({ error });
    await expect(logoutAction()).rejects.toBe(error);
    expect(mocks.redirect).not.toHaveBeenCalled();
  });
});

describe('sign-in landing', () => {
  const academy = { id: '20000000-0000-4000-8000-000000000001', name: 'Mapo', slug: 'mapo' };

  it('sends a member straight to their academy instead of through /welcome', async () => {
    mocks.signInWithPassword.mockResolvedValue({ data: { session: { access_token: 'access-token' } }, error: null });
    mocks.bootstrap.mockResolvedValue(accountWith([{ academy }]));

    await loginAction({}, formData({ ...loginFields, captchaToken: 'turnstile-token' }));

    expect(mocks.bootstrap).toHaveBeenCalledOnce();
    expect(mocks.redirect).toHaveBeenCalledWith('/academy/mapo/learn/classes', 'replace');
  });

  it('sends a new signup with a session straight to its landing page', async () => {
    mocks.signUp.mockResolvedValue({ data: { session: { access_token: 'access-token' }, user: { identities: [{}] } }, error: null });
    mocks.bootstrap.mockResolvedValue(accountWith([{ academy }]));

    await signupAction({}, formData({ ...signupFields, captchaToken: 'turnstile-token' }));

    expect(mocks.redirect).toHaveBeenCalledWith('/academy/mapo/learn/classes', 'replace');
  });

  it('returns to the page a signed-out visit opened, query included', async () => {
    mocks.signInWithPassword.mockResolvedValue({ data: { session: { access_token: 'access-token' } }, error: null });
    mocks.bootstrap.mockResolvedValue(accountWith([{ academy }]));
    mocks.jar.set('cove_return_to', '/academy/mapo/learn/exercises/7bf8?classId=c1');

    await loginAction({}, formData({ ...loginFields, captchaToken: 'turnstile-token' }));

    expect(mocks.redirect).toHaveBeenCalledWith('/academy/mapo/learn/exercises/7bf8?classId=c1', 'replace');
    expect(mocks.jar.has('cove_return_to')).toBe(false);
  });

  it('ignores a stored page in an academy this account does not belong to', async () => {
    mocks.signInWithPassword.mockResolvedValue({ data: { session: { access_token: 'access-token' } }, error: null });
    mocks.bootstrap.mockResolvedValue(accountWith([{ academy }]));
    mocks.jar.set('cove_return_to', '/academy/gangnam/learn/courses');

    await loginAction({}, formData({ ...loginFields, captchaToken: 'turnstile-token' }));

    expect(mocks.redirect).toHaveBeenCalledWith('/academy/mapo/learn/classes', 'replace');
    expect(mocks.jar.has('cove_return_to')).toBe(false);
  });

  it('ignores a stored page that would leave the site', async () => {
    mocks.signInWithPassword.mockResolvedValue({ data: { session: { access_token: 'access-token' } }, error: null });
    mocks.bootstrap.mockResolvedValue(accountWith([{ academy }]));
    mocks.jar.set('cove_return_to', '//evil.example/academy/mapo');

    await loginAction({}, formData({ ...loginFields, captchaToken: 'turnstile-token' }));

    expect(mocks.redirect).toHaveBeenCalledWith('/academy/mapo/learn/classes', 'replace');
  });

  it('lets a pending invitation win over the stored page', async () => {
    mocks.signInWithPassword.mockResolvedValue({ data: { session: { access_token: 'access-token' } }, error: null });
    mocks.bootstrap.mockResolvedValue(accountWith([{ academy }]));
    mocks.jar.set('cove_invitation', 'token');
    mocks.jar.set('cove_return_to', '/academy/mapo/learn/courses');

    await loginAction({}, formData({ ...loginFields, captchaToken: 'turnstile-token' }));

    expect(mocks.redirect).toHaveBeenCalledWith('/invite', 'replace');
  });

  it('marks a password sign-in, so an ended session returns to this form', async () => {
    mocks.signInWithPassword.mockResolvedValue({ data: { session: { access_token: 'access-token' } }, error: null });
    mocks.bootstrap.mockResolvedValue(accountWith([{ academy }]));
    mocks.jar.set('cove_sign_in_via', 'dlab');

    await loginAction({}, formData({ ...loginFields, captchaToken: 'turnstile-token' }));

    expect(mocks.jar.has('cove_sign_in_via')).toBe(false);
  });

  it('falls back to /welcome, which explains the failure, when the account cannot be read', async () => {
    mocks.signInWithPassword.mockResolvedValue({ data: { session: { access_token: 'access-token' } }, error: null });
    mocks.bootstrap.mockRejectedValue(new Error('api unavailable'));

    await loginAction({}, formData({ ...loginFields, captchaToken: 'turnstile-token' }));

    expect(mocks.redirect).toHaveBeenCalledWith('/welcome', 'replace');
  });
});
