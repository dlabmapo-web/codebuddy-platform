// @vitest-environment happy-dom
import { expect, it } from 'vitest';
import { codeFragment, codeTokens } from './code-example-tokens';

function render(language: Parameters<typeof codeTokens>[0], source: string) {
  const fragment = codeFragment(document, source, codeTokens(language, source))!;
  expect(fragment.textContent).toBe(source);
  return fragment;
}

it('colors markup without interpreting entities, event attributes or literal tags as DOM', () => {
  const source = '<!-- 안녕 👋 -->\n<div title="a > b">&amp;<img onerror="x"></div>\n<div>text</div>';
  const fragment = render('html', source);
  expect(fragment.querySelector('img, div, [onerror]')).toBeNull();
  expect(fragment.querySelector('.syntax-string')?.textContent).toBe('"a > b"');
  expect(fragment.querySelector('.syntax-comment')?.textContent).toBe('<!-- 안녕 👋 -->');
  expect(Array.from(fragment.querySelectorAll('.syntax-tag'), tag => tag.textContent))
    .toEqual(['div', 'img', 'div', 'div', 'div']);
});

it('colors CSS and JavaScript separately and inside HTML, leaving data scripts alone', () => {
  const css = '.card { color: #336699; padding: 12px; }';
  const js = 'const message = "안녕 👋";\n\tconsole.log(message);\n';
  const stylesheet = render('css', css);
  expect(stylesheet.querySelector('.syntax-tag')?.textContent).toBe('card');
  expect(stylesheet.querySelector('.syntax-attribute')?.textContent).toBe('color');
  expect(stylesheet.querySelector('.syntax-value')?.textContent).toBe('#336699');
  expect(render('javascript', js).querySelector('.syntax-string')?.textContent).toBe('"안녕 👋"');
  const mixed = render('html', `<style>${css}</style><script type="module">${js}</script><script type="application/json">{"x":42}</script>`);
  expect(mixed.querySelector('style, script')).toBeNull();
  expect(mixed.querySelector('.syntax-keyword')?.textContent).toBe('const');
  expect(mixed.querySelector('.syntax-value')?.textContent).toBe('#336699');
  expect(mixed.textContent).toContain('{"x":42}');
  expect(Array.from(mixed.querySelectorAll('.syntax-value'), el => el.textContent)).not.toContain('42');
});

it('preserves incomplete examples and declines excessive ranges', () => {
  render('html', '<p>한글\n<a href="unfinished');
  render('javascript', 'function factorial(n) {\n  if (n === 1) return');
  expect(codeTokens('html', '<b></b>'.repeat(2501))).toEqual([]);
});

it('rejects invalid ranges before touching the source', () => {
  const range = { from: 0, to: 2, className: 'syntax-tag' };
  expect(codeFragment(document, 'xyz', [range, { ...range, from: 1 }])).toBeNull();
  expect(codeFragment(document, 'xyz', [{ ...range, to: 4 }])).toBeNull();
  expect(codeFragment(document, 'xyz', [{ ...range, from: -1 }])).toBeNull();
});
