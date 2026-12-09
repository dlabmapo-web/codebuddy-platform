'use client';

import en from '@cove/i18n/locales/en/common.json';
import { useContext } from 'react';
import { useLayoutTranslation } from '@/i18n';
import { I18nLayoutContext } from '@/i18n/layout-translations-provider';

/**
 * A studio page that threw.
 *
 * Below the chrome, so the sidebar and header stay: the reader keeps their
 * way out of the page that failed, which is the difference between a broken
 * page and a broken app.
 *
 * `retry()` fetches and re-renders the segment beneath this boundary. It is
 * offered rather than a page reload because the frame around it is still
 * intact and still correct — throwing the whole document away to recover one
 * column would cost the reader their place for no reason. Not `reset()`: that
 * re-renders without fetching, so a failure on the server — the academy check
 * itself, say — came straight back and the button did nothing.
 *
 * The message does not name a cause. A boundary catches everything from an
 * unreachable API to a bug in a chart, and a sentence that guessed which one
 * would be wrong most of the time. What it can honestly say is what happened,
 * what to try, and who to tell when trying does not work.
 */
export default function StudioError({ retry }: {
  error: Error & { digest?: string };
  retry: () => void;
}) {
  const { t } = useLayoutTranslation('common');
  const scoped = Boolean(useContext(I18nLayoutContext));

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-1 items-start px-5 py-7">
      <div className="w-full max-w-md rounded-card border border-danger/25 bg-danger/5 p-6">
        <h1 className="text-[17px] font-bold text-danger">
          {scoped ? t('boundary.error_title') : en.boundary.error_title}
        </h1>
        <p className="mt-2 text-[14px] leading-[1.65] text-sub">
          {scoped ? t('boundary.error_body') : en.boundary.error_body}
        </p>
        <button
          className="mt-4 inline-flex h-9 items-center rounded-lg bg-danger px-3.5 text-[13px] font-bold text-on-danger transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-danger/40"
          onClick={retry}
          type="button"
        >
          {scoped ? t('action.try_again') : en.action.try_again}
        </button>
      </div>
    </div>
  );
}
