/**
 * Stored rich text predates the cross-origin isolation policy, so existing
 * image markup may not carry `crossorigin`. Tiptap owns this HTML and emits
 * ordinary `<img ...>` tags, which lets us upgrade it at the render boundary
 * without migrating persisted course content.
 */
export function withAnonymousImageCors(content: string): string {
  return content.replace(
    /<img\b(?![^>]*\bcrossorigin\s*=)([^>]*)>/gi,
    '<img crossorigin="anonymous"$1>',
  );
}

/**
 * Chrome can translate a frame before its load handler runs. Set exclusions
 * in the initial srcDoc on both server and client. The input is serialized
 * lesson HTML. Skip quoted attributes (including alt text that looks like
 * markup) and leave escaped example source and whitespace untouched.
 */
export function protectLessonLiterals(html: string): string {
  return html.replace(/<[a-z](?:[^<>"']|"[^"]*"|'[^']*')*>/gi, tag =>
    tag.replace(/^<(pre|code|kbd|samp|img)(?=[\s/>])/i, '<$1 translate="no"'),
  );
}
