import { match } from '@formatjs/intl-localematcher';
import Negotiator from 'negotiator';
import { cookies, headers } from 'next/headers';
import { cache } from 'react';
import { defaultLocale, isSiteLocale, localeCookieName, siteLocales, type Locale } from '@cove/i18n/settings';
import { resolveAcademyOrLobbyRoute, type AcademyRouteIdentity } from '@/lib/academy-route';
import { academyLocaleCookie, type VietnameseAcademyId } from '../studio-locales';
import { academyLocaleHeader } from './academy-locale-header';

export type StudioLocalePolicy = { locale: Locale; vietnameseAcademyId: VietnameseAcademyId };

/** The normal cookie and browser defaults never select Vietnamese. */
export const getBaseLocale = cache(async () => {
  const saved = (await cookies()).get(localeCookieName)?.value;
  return negotiateBaseLocale(saved, (await headers()).get('accept-language'));
});

export function negotiateBaseLocale(saved: string | undefined, acceptLanguage: string | null): Locale {
  if (isSiteLocale(saved)) return saved;
  try {
    const requested = new Negotiator({ headers: { 'accept-language': acceptLanguage ?? undefined } })
      .languages().filter((language) => language !== '*');
    const matched = match(requested, [...siteLocales], defaultLocale);
    return isSiteLocale(matched) ? matched : defaultLocale;
  } catch {
    return defaultLocale;
  }
}

type LocaleAcademy = Pick<AcademyRouteIdentity, 'academyId' | 'vietnameseEnabled'> | null;

/** A route handler can pass its authorized academy without repeating its guard. */
export async function readAcademyLocalePolicy(identity: LocaleAcademy | Promise<LocaleAcademy>): Promise<StudioLocalePolicy> {
  const [academy, base, cookieStore] = await Promise.all([identity, getBaseLocale(), cookies()]);
  const vietnameseAcademyId = academy?.vietnameseEnabled ? academy.academyId : null;
  return {
    vietnameseAcademyId,
    locale: vietnameseAcademyId && cookieStore.get(academyLocaleCookie(vietnameseAcademyId))?.value === 'vi'
      ? 'vi'
      : base,
  };
}

/**
 * The existing academy guard is request-cached and already carries the flag.
 *
 * The root layout asks this for the document's language, so a guard that
 * failed — rather than refused — must not fail the document with it. The
 * academy layout reports that failure; the language falls back to the base
 * one, as it does for a reader the guard refuses.
 */
export const getAcademyLocalePolicy = cache((slug: string) => readAcademyLocalePolicy(
  resolveAcademyOrLobbyRoute(slug).catch(() => null),
));

export const getLocale = cache(async (): Promise<Locale> => {
  const slug = (await headers()).get(academyLocaleHeader);
  return slug ? (await getAcademyLocalePolicy(slug)).locale : getBaseLocale();
});
