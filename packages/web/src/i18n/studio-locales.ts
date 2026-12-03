import { locales, siteLocales, type Locale } from '@cove/i18n/settings';

/** Review the Vietnamese release in development or an opted-in preview build. */
export const studioLocales: readonly Locale[] =
  process.env.NEXT_PUBLIC_COVE_VIETNAMESE === 'true' ||
  (process.env.NODE_ENV === 'development' && process.env.NEXT_PUBLIC_COVE_VIETNAMESE !== 'false')
    ? locales
    : siteLocales;

export function isStudioLocale(value: string | undefined): value is Locale {
  return studioLocales.some((locale) => locale === value);
}

/** Generated replies and downloadable workbooks still support only en/ko. */
export function generatedContentLocale(language: string): 'en' | 'ko' {
  return language === 'ko' || language.startsWith('ko-') ? 'ko' : 'en';
}
