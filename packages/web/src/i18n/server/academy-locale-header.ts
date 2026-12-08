export const academyLocaleHeader = 'x-cove-studio-academy';

export function academyLocaleSlug(pathname: string): string | null {
  const match = /^\/academy\/([a-z0-9]+(?:-[a-z0-9]+)*)(?:\/|$)/.exec(pathname);
  const slug = match?.[1];
  return slug && slug.length >= 2 && slug.length <= 60 ? slug : null;
}

/** A hint about routing, never a grant of academy access. */
export function academyLocaleHeaders(incoming: Headers, slug: string | null): Headers {
  const outgoing = new Headers(incoming);
  outgoing.delete(academyLocaleHeader);
  if (slug) outgoing.set(academyLocaleHeader, slug);
  return outgoing;
}
