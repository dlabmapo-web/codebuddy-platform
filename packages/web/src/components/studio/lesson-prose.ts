/**
 * Chrome's “Always translate” can replace text before React hydrates. Accept
 * that browser-owned rendering only on a prose leaf or a frame's title.
 * Use a source key on changing text so replacing it never touches siblings.
 */
export function lessonProse(enabled: boolean) {
  return enabled
    ? { translate: 'yes' as const, suppressHydrationWarning: true }
    : { translate: 'no' as const };
}

/** Read only instruction text. The template stays inert and never joins the page. */
export function readingText(content: string, inline?: (text: string) => string) {
  const template = document.createElement('template');
  template.innerHTML = content;
  const root = template.content;
  for (const node of root.querySelectorAll('script,style,template,iframe,pre,img,button,input,textarea,[hidden],[aria-hidden="true"],[translate="no"]')) node.remove();
  for (const node of root.querySelectorAll('code,kbd,samp')) {
    if (inline) node.replaceWith(inline(node.textContent ?? ''));
    else node.remove();
  }
  for (const node of root.querySelectorAll('p,br,div,li,h1,h2,h3,h4,h5,h6,tr,td,th,blockquote')) node.after('\n');
  return (root.textContent ?? '').replace(/\n+/g, '\n').trim();
}
