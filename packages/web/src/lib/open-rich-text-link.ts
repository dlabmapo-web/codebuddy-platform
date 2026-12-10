export function isOpenableRichTextLink(link: HTMLAnchorElement): boolean {
  return link.namespaceURI === 'http://www.w3.org/1999/xhtml'
    && Boolean(link.getAttribute('href')?.trim())
    && ['http:', 'https:', 'mailto:'].includes(link.protocol);
}

export function openRichTextLink(event: MouseEvent, root: HTMLElement): boolean {
  if (event.defaultPrevented || event.button !== 0 || event.shiftKey || event.altKey) return false;

  if (!(event.target instanceof Element)) return false;
  const link = event.target.closest<HTMLAnchorElement>('a[href]');
  if (!link || !root.contains(link) || link.hasAttribute('download') || !isOpenableRichTextLink(link)) return false;

  const selection = root.ownerDocument.getSelection();
  if (selection && !selection.isCollapsed && root.contains(selection.anchorNode)) return false;

  event.preventDefault();
  window.open(link.href, '_blank', 'noopener,noreferrer');
  return true;
}
