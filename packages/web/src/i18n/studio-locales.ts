import { locales, siteLocales, type Locale } from '@cove/i18n/settings';

/** A verified academy ID when that academy offers Vietnamese, otherwise null. */
export type VietnameseAcademyId = string | null;

export function studioLocalesFor(academyId: VietnameseAcademyId): readonly Locale[] {
  return academyId ? locales : siteLocales;
}

export function isStudioLocale(value: string | undefined, academyId: VietnameseAcademyId): value is Locale {
  return studioLocalesFor(academyId).some((locale) => locale === value);
}

export function academyLocaleCookie(academyId: string): string {
  return `cove_academy_locale_${academyId}`;
}

/** The generated workbook contract still supports only en/ko. */
export function generatedContentLocale(language: string): 'en' | 'ko' {
  return language === 'ko' || language.startsWith('ko-') ? 'ko' : 'en';
}
