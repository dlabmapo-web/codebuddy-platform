import { SkeletonChrome, SkeletonColumn } from '@/components/studio/skeletons';
import { initTranslations } from '@/i18n/init-translations';
import { getBaseLocale } from '@/i18n/server/get-locale';

/**
 * Cold entry into the studio: a refresh, or a first arrival from outside it.
 *
 * This is the one place the chrome itself is drawn. It sits above
 * `academy/[academySlug]/layout.tsx`, which reads the account and so blocks
 * until it answers — `loading.tsx` does not cover a layout in its own segment,
 * but it does cover the layouts below it, which is exactly this case.
 *
 * Once inside an academy, the chrome is a layout and Next does not re-render
 * it, so every navigation from here on keeps the real sidebar and falls to a
 * content-only skeleton instead.
 */
export default async function StudioLoading() {
  // Above the academy provider, so this label must not inherit another route's language.
  const { t } = await initTranslations(await getBaseLocale(), ['common'] as const);

  return (
    <SkeletonChrome label={t('state.loading')}>
      <div className="mx-auto w-full max-w-6xl flex-1 px-5 py-7">
        <SkeletonColumn heights={[3, 12, 16, 14]} />
      </div>
    </SkeletonChrome>
  );
}
