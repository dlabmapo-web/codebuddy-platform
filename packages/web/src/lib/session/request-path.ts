/**
 * The page a server render is for, as the proxy saw it.
 *
 * A server component is not told its own URL. The proxy sees it already
 * normalized — a router fetch looks like the page address, without Next's
 * `_rsc` marker — and forwards it here so a read that finds the session ended
 * can send the visitor back to the page they asked for.
 */
export const requestPathHeader = 'x-cove-path';

/** Replace any inbound value: a client must not choose where it returns to. */
export function withRequestPath(headers: Headers, url: URL | null): Headers {
  headers.delete(requestPathHeader);
  if (url) {
    const search = new URLSearchParams(url.search);
    search.delete('_rsc');
    const query = search.toString();
    headers.set(requestPathHeader, `${url.pathname}${query ? `?${query}` : ''}`);
  }
  return headers;
}
