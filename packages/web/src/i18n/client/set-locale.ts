import {
  localeCookieMaxAge,
  localeCookieName,
  type Locale,
} from '@cove/i18n/settings';
import { academyLocaleCookie, isStudioLocale, type VietnameseAcademyId } from '../studio-locales';

/** Keep the ordinary en/ko choice separate from the academy's vi override. */
export function setBrowserLocale(locale: Locale, academyId: VietnameseAcademyId, reload = true): void {
  if (!isStudioLocale(locale, academyId)) return;
  const scoped = academyId ? academyLocaleCookie(academyId) : null;
  const write = (key: string, value: string, age: number) => {
    document.cookie = `${key}=${value}; path=/; max-age=${age}; SameSite=Lax`;
  };
  if (locale === 'vi' && scoped) write(scoped, locale, localeCookieMaxAge);
  if (locale !== 'vi') {
    write(localeCookieName, locale, localeCookieMaxAge);
    if (scoped) write(scoped, '', 0);
  }
  if (reload) window.location.reload();
}
