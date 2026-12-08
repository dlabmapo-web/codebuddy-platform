'use client';

import { type i18n as I18n, type Resource } from 'i18next';
import { createContext, useContext, useLayoutEffect, useMemo, type ReactNode } from 'react';

import { initTranslationsSync } from './init-translations';
import type { VietnameseAcademyId } from './studio-locales';

/**
 * The app-shell i18next instance, kept in its own context rather than
 * `I18nextProvider`'s.
 *
 * `useTranslation` resolves to the *nearest* i18next context. The moment a page
 * wraps itself in `PageTranslationsProvider` for a page-only namespace, every
 * shell component under it — sidebar, header, language switcher — would
 * silently lose the layout's namespaces. A separate context makes the shell
 * immune to whatever a page does below it.
 */
export const I18nLayoutContext = createContext<I18n | undefined>(undefined);
const VietnameseAcademyContext = createContext<VietnameseAcademyId>(null);

export function useVietnameseAcademyId(): VietnameseAcademyId {
  return useContext(VietnameseAcademyContext);
}

export function StudioDocumentLanguage({ locale }: { locale: string }) {
  // The document root is reused on soft navigation. Server render sets the
  // first lang and the mounted route scope updates it on a scope change.
  useLayoutEffect(() => { document.documentElement.lang = locale; }, [locale]);
  return null;
}

export function LayoutTranslationsProvider({
  children,
  locale,
  namespaces,
  resources,
  vietnameseAcademyId = null,
  syncDocumentLanguage = false,
}: {
  children: ReactNode;
  locale: string;
  namespaces: readonly string[];
  resources: Resource;
  vietnameseAcademyId?: VietnameseAcademyId;
  syncDocumentLanguage?: boolean;
}) {
  const i18n = useMemo(() => initTranslationsSync(locale, namespaces, resources), [locale, namespaces, resources]);

  return (
    <I18nLayoutContext.Provider value={i18n}>
      <VietnameseAcademyContext.Provider value={vietnameseAcademyId}>
        {syncDocumentLanguage ? <StudioDocumentLanguage locale={locale} /> : null}
        {children}
      </VietnameseAcademyContext.Provider>
    </I18nLayoutContext.Provider>
  );
}
