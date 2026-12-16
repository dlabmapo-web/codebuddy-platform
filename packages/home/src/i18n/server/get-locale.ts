import { cookies } from "next/headers";
import { cache } from "react";
import {
  defaultLocale,
  isSiteLocale,
  localeCookieName,
  type SiteLocale,
} from "@cove/i18n/settings";

// The public site opens in Korean until the visitor chooses a language.
export const getLocale = cache(async (): Promise<SiteLocale> => {
  const saved = (await cookies()).get(localeCookieName)?.value;
  return isSiteLocale(saved) ? saved : defaultLocale;
});
