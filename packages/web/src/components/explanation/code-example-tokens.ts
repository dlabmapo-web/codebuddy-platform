import { parser as css } from '@lezer/css';
import { highlightTree, tagHighlighter, tags } from '@lezer/highlight';
import { configureNesting, parser as html } from '@lezer/html';
import { parser as javascript } from '@lezer/javascript';

// Only parse script/style bodies whose declared type is one we understand.
const parsers = {
  css,
  javascript,
  html: html.configure({
    wrap: configureNesting([
      { tag: 'style', parser: css, attrs: ({ type }) => !type || /^text\/css$/i.test(type) },
      { tag: 'script', parser: javascript, attrs: ({ type }) =>
        !type || /^(module|(?:application|text)\/(?:javascript|ecmascript))$/i.test(type) },
    ]),
  }),
};

const colors = tagHighlighter([
  { tag: [tags.tagName, tags.className, tags.labelName], class: 'syntax-tag' },
  { tag: [tags.attributeName, tags.propertyName], class: 'syntax-attribute' },
  { tag: [tags.string, tags.attributeValue], class: 'syntax-string' },
  { tag: [tags.documentMeta, tags.number, tags.unit, tags.atom, tags.color], class: 'syntax-value' },
  { tag: tags.keyword, class: 'syntax-keyword' },
  { tag: tags.comment, class: 'syntax-comment' },
]);

const maxRanges = 5_000;
type Range = { from: number; to: number; className: string };

export function codeTokens(language: keyof typeof parsers, source: string) {
  const ranges: Range[] = [];
  highlightTree(parsers[language].parse(source), colors, (from, to, className) => {
    if (ranges.length <= maxRanges) ranges.push({ from, to, className });
  });
  return ranges.length > maxRanges ? [] : ranges;
}

/** The parser supplies offsets only. Even HTML examples remain literal text. */
export function codeFragment(document: Document, source: string, ranges: Range[]) {
  if (!ranges.length) return null;
  const fragment = document.createDocumentFragment();
  let offset = 0;
  for (const { from, to, className } of ranges) {
    if (from < offset || to <= from || to > source.length) return null;
    if (offset < from) fragment.append(source.slice(offset, from));
    const span = document.createElement('span');
    span.className = className;
    span.textContent = source.slice(from, to);
    fragment.append(span);
    offset = to;
  }
  if (offset < source.length) fragment.append(source.slice(offset));
  return fragment.textContent === source ? fragment : null;
}
