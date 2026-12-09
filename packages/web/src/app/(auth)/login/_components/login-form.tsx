'use client';

import { CircleCheck } from 'lucide-react';
import Link from 'next/link';
import { useActionState, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { publicConfig } from '@/lib/config';

import { loginAction, type AuthFormState } from '../../actions';
import { AuthDivider } from '../../_components/auth-divider';
import { PasswordField, TextField } from '../../_components/form-fields';
import { SocialLoginButtons } from '../../_components/social-login-buttons';
import { AuthSubmitButton } from '../../_components/submit-button';
import { TurnstileChallenge } from '../../_components/turnstile-challenge';
import { loginSubmitBlock } from '../../_lib/submit-block';
import { useAuthSubmission } from '../../_lib/use-auth-submission';

const initialState: AuthFormState = {};

export function LoginForm({
  dlabEnabled = false,
  initialError,
  passwordReset = false,
  sessionEnded = false,
  signupComplete = false,
}: {
  /** DLAB sign-in sits beside Google below the divider (QA-01). */
  dlabEnabled?: boolean;
  initialError?: string;
  signupComplete?: boolean;
  /** Arrived here from a completed password reset, which requires a fresh sign-in. */
  passwordReset?: boolean;
  /** Sent here because the session ended; signing in returns to that page. */
  sessionEnded?: boolean;
}) {
  const { t } = useTranslation('auth');
  const [state, action, pending] = useActionState(loginAction, initialState);
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [captchaToken, setCaptchaToken] = useState<string | null>(null);
  const [challengeKey, setChallengeKey] = useState(0);
  // A correct sign-in ends in a redirect, so this form is never re-rendered
  // with an answer — it is replaced. `busy` therefore has to outlive `pending`
  // and carry through to the destination, or the button snaps back to "Sign in"
  // while the browser is still fetching it.
  const submission = useAuthSubmission(state, pending);
  const waitingForCaptcha = loginSubmitBlock({
    captchaRequired: Boolean(publicConfig.turnstileSiteKey),
    captchaToken,
  }) !== null;

  function submit(formData: FormData) {
    if (!submission.begin()) return;
    // Capture autofill too: password managers may update the DOM without an
    // input event. Keep credentials only in this mounted client component.
    setIdentifier(String(formData.get('identifier') ?? ''));
    setPassword(String(formData.get('password') ?? ''));
    setCaptchaToken(null);
    setChallengeKey((current) => current + 1);
    action(formData);
  }

  return (
    <div>
      {signupComplete ? (
        <p role="status" className="mb-6 rounded-xl border border-success/25 bg-success/10 p-4 text-sm text-success">
          {t('error.signup_student_sign_in')}
        </p>
      ) : null}
      {passwordReset ? (
        <div
          className="mb-6 flex gap-3.5 rounded-2xl border border-success/25 bg-success/10 p-5"
          role="status"
        >
          <CircleCheck aria-hidden className="mt-0.5 shrink-0 text-success" size={22} strokeWidth={2} />
          <div>
            <p className="text-[15px] font-bold text-ink">
              {t('login.reset_success_title')}
            </p>
            <p className="mt-1 text-[14px] leading-6 text-sub">
              {t('login.reset_success_body')}
            </p>
          </div>
        </div>
      ) : null}
      {sessionEnded && !passwordReset && !signupComplete ? (
        <p role="status" className="mb-6 rounded-xl border border-border bg-card p-4 text-sm text-sub">
          {t('login.session_ended')}
        </p>
      ) : null}

      <form action={submit} className="space-y-5">
        <TextField
          autoComplete="username"
          label={t('field.username')}
          name="identifier"
          placeholder={t('field.username')}
          hint={t('login.username_forgot_hint')}
          value={identifier}
          onValueChange={setIdentifier}
          required
        />

        <div>
          <PasswordField
            label={t('field.password')}
            placeholder={t('field.password')}
            showIcon={false}
            value={password}
            onValueChange={setPassword}
          />
          <Link className="mt-2 inline-block text-[14px] font-semibold text-brand hover:text-brand-deep" href="/forgot-password">
            {t('login.forgot_password')}
          </Link>
        </div>

        {publicConfig.turnstileSiteKey ? (
          <>
            <input
              name="captchaToken"
              type="hidden"
              value={captchaToken ?? ''}
            />
            <TurnstileChallenge
              action="login"
              key={challengeKey}
              onTokenChange={setCaptchaToken}
              siteKey={publicConfig.turnstileSiteKey}
            />
          </>
        ) : null}

        {state.message || initialError ? (
          <p className="text-[14px] text-danger" role="alert">
            {state.message ?? initialError}
          </p>
        ) : null}

        <AuthSubmitButton
          busy={submission.busy}
          busyLabel={t('login.submitting')}
          disabled={waitingForCaptcha}
        >
          {t('login.submit')}
        </AuthSubmitButton>
        {/* A disabled button that says nothing reads as a broken one. The only
            thing that holds this one is the security check, so it says so. */}
        {waitingForCaptcha ? (
          <p aria-live="polite" className="text-[13px] text-sub">
            {t('captcha.pending')}
          </p>
        ) : null}
      </form>

      <AuthDivider label={t('divider.or')} />
      <SocialLoginButtons dlab={dlabEnabled} />

      <p className="mt-7 text-center text-[15px] text-sub">
        {t('login.no_account')}{' '}
        <Link className="font-bold text-brand hover:text-brand-deep" href="/signup">
          {t('login.create_account')}
        </Link>
      </p>
    </div>
  );
}
