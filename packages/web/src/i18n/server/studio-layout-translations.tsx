import type { ReactNode } from 'react';

import { initTranslations } from '../init-translations';
import { LayoutTranslationsProvider } from '../layout-translations-provider';
import { layoutNamespaces } from '../namespaces';
import { getBaseLocale, type StudioLocalePolicy } from './get-locale';

export function BaseStudioLayoutTranslations({ children }: { children: ReactNode }) {
  return <StudioLayoutTranslations>{children}</StudioLayoutTranslations>;
}

export async function StudioLayoutTranslations({ children, policy }: { children: ReactNode; policy?: StudioLocalePolicy }) {
  const locale = policy?.locale ?? await getBaseLocale();
  const { resources } = await initTranslations(locale, layoutNamespaces);
  return (
    <LayoutTranslationsProvider
      locale={locale}
      namespaces={layoutNamespaces}
      resources={resources}
      syncDocumentLanguage
      vietnameseAcademyId={policy?.vietnameseAcademyId}
    >
      {children}
    </LayoutTranslationsProvider>
  );
}
