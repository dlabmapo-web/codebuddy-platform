import type { Metadata } from 'next';

import type { TranslationKey } from '@/i18n';
import type { LayoutNamespace, PageNamespace } from '@/i18n/namespaces';
import { getServerTranslation } from '@/i18n/server/get-server-translation';

/**
 * A page's browser-tab title from its own translated heading.
 *
 * The root layout adds the product name through its title template.
 */
export function pageTitle<Ns extends LayoutNamespace | PageNamespace>(
  namespace: Ns,
  key: TranslationKey<Ns>,
): () => Promise<Metadata> {
  return async () => {
    const { t } = await getServerTranslation([namespace]);
    return { title: (t as unknown as (key: string) => string)(key as string) };
  };
}

/**
 * A title taken from the thing the page shows.
 *
 * `read` must be the page's own `cache()`d read, so naming the tab costs no
 * request. The page answers for a failed read; the tab keeps the product name.
 * Never pass a student's name: these tabs are projected in class.
 */
export async function titleFrom(
  read: () => Promise<string | null | undefined>,
): Promise<Metadata> {
  try {
    const title = await read();
    return title ? { title } : {};
  } catch {
    return {};
  }
}
