import { lessonImageRoute, lessonImageUrl, type LessonImageQuery } from '@cove/shared';
import { DomUtils, parseDocument } from 'htmlparser2';

// Only the editor's ordinary reading vocabulary may share the app document.
// Imported documents outside this subset keep their script-disabled frame.
const elements = new Set(('div p br strong b em i u s mark span code pre kbd samp ul ol li blockquote ' +
  'h1 h2 h3 h4 hr a img table thead tbody tfoot tr th td colgroup col sub sup figure figcaption').split(' '));
// Keep the narrower quiz vocabulary. Other imports go through the existing browser sanitizer.
const choiceElements = new Set('p br strong b em i u s code pre ul ol li blockquote h1 h2 h3 h4 a img'.split(' '));
const literals = new Set(['pre', 'code', 'kbd', 'samp', 'img']);
const color = /^(?:#[\da-f]{3,8}|(?:black|white|transparent)|rgba?\([\d\s.,/%]+\))$/i;
const styles = new Map([
  ['color', color], ['background-color', color],
  ['text-align', /^(left|center|right|justify)$/],
  ['font-size', /^(12|14|16|18|20|24|28|32)px$/],
  ['width', /^\d{1,4}px$/],
]);

function supportedStyle(style: string) {
  return style.split(';').every(declaration => {
    if (!declaration.trim()) return true;
    const colon = declaration.indexOf(':');
    return colon > 0 && styles.get(declaration.slice(0, colon).trim())?.test(declaration.slice(colon + 1).trim());
  });
}

const privateImage = /^cove-asset:([\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12})$/i;
const webUrl = /^(?:https?:\/\/|\/(?![\\/]))/i;

/** Parse identically at server render and hydration. Rebuild every attribute
 * from a fixed list, then let the HTML serializer escape text and values. */
export function lessonMarkup(content: string, { images, choice = false }: {
  images?: LessonImageQuery | null;
  choice?: boolean;
} = {}): string | null {
  const allowed = choice ? choiceElements : elements;
  const document = parseDocument(content);
  let firstPicture = true;
  const visit = (nodes: typeof document.children, depth: number): boolean => {
    if (depth > 64) return false;
    for (const node of nodes) {
      if (node.type === 'text') continue;
      if (node.type !== 'tag' || !allowed.has(node.name)) return false;
      const { name, attribs: source } = node;
      if ('hidden' in source || source['aria-hidden'] === 'true') return false;
      const attrs: Record<string, string> = {};
      if (literals.has(name)) attrs.translate = 'no';
      if (!choice && source.style) {
        if (!supportedStyle(source.style)) return false;
        attrs.style = source.style;
      }
      if (name === 'div' && /^(practice|mission|warning|note)$/.test(source['data-callout'] ?? '')) {
        attrs['data-callout'] = source['data-callout']!;
      }
      if (!choice && (name === 'pre' || name === 'code')) {
        if (source['data-language']) attrs['data-language'] = source['data-language'];
        if (source['data-filename']) attrs['data-filename'] = source['data-filename'];
        if (source.class && /^language-[\w+-]+$/.test(source.class)) attrs.class = source.class;
      }
      if (name === 'a' && source.href && (choice ? /^(?:https?:\/\/|mailto:)/i.test(source.href)
        : webUrl.test(source.href) || /^(?:mailto:|#)/i.test(source.href))) {
        attrs.href = source.href;
        attrs.target = '_blank';
        attrs.rel = 'noopener noreferrer';
      }
      if (name === 'img') {
        const src = source.src ?? '';
        const id = privateImage.exec(src)?.[1];
        if (id) {
          if (!choice) attrs['data-lesson-image'] = id.toLowerCase();
          if (images) {
            attrs.crossorigin = 'anonymous';
            attrs.src = lessonImageUrl(id.toLowerCase(), images);
          }
        } else if (!choice && (webUrl.test(src) || /^data:image\/(?:png|gif|jpeg|webp|avif|bmp|svg\+xml)[;,]/i.test(src))) {
          attrs.crossorigin = 'anonymous';
          attrs.src = src;
        }
        // Explanations can arrive with private URLs already resolved.
        if (firstPicture && attrs.src?.startsWith(lessonImageRoute)) {
          attrs.fetchpriority = 'high';
          firstPicture = false;
        }
        attrs.alt = source.alt ?? '';
        if (!choice && source.width && /^\d{1,4}$/.test(source.width)) attrs.width = source.width;
      }
      if (name === 'span' && source.class === 'cove-image-missing') attrs.class = source.class;
      if (name === 'th' || name === 'td') {
        for (const key of ['colspan', 'rowspan']) {
          const value = source[key];
          if (value && /^\d{1,3}$/.test(value)) attrs[key] = value;
        }
      }
      if (!choice && name === 'ol' && source.start && /^-?\d+$/.test(source.start)) attrs.start = source.start;
      node.attribs = attrs;
      if (!visit(node.children, depth + 1)) return false;
    }
    return true;
  };
  return visit(document.children, 0) ? DomUtils.getInnerHTML(document, { encodeEntities: 'utf8' }) : null;
}
