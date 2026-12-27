import { expect, it } from 'vitest';
import { lessonMarkup } from './lesson-markup';

it('renders ordinary reading content with literal values protected in the first HTML', () => {
  const body = lessonMarkup('<div data-callout="practice">실습</div><p style="color:#123456">안녕 <code>print</code></p>' +
    '<pre data-filename="a.html" data-language="html"><code>&lt;p&gt;안녕&lt;/p&gt;\n</code></pre>');
  expect(body).toContain('<div data-callout="practice">실습</div>');
  expect(body).toContain('<p style="color:#123456">안녕 <code translate="no">print</code>');
  expect(body).toContain('data-filename="a.html"');
  expect(body).toContain('data-language="html"');
  expect(body).toContain('&lt;p&gt;안녕&lt;/p&gt;\n');
});

it('keeps unsupported documents isolated and never adopts arbitrary attributes', () => {
  for (const content of ['<style>p{color:red}</style>', '<iframe></iframe>', '<svg></svg>',
    '<form></form>', '<p style="position:fixed">x</p>', '<p hidden>private</p>', '<script>ignored</script>']) {
    expect(lessonMarkup(content)).toBeNull();
  }
  const safe = lessonMarkup('<p id="page" class="fixed" onclick="bad()" translate="no">문제</p>' +
    '<a href="javascript:bad()">invalid</a><a href="https://example.org" target="_self">valid</a>');
  expect(safe).toBe('<p>문제</p><a>invalid</a><a href="https://example.org" target="_blank" rel="noopener noreferrer">valid</a>');
});

it('emits only inert asset handles and safe image attributes', () => {
  const id = '11111111-1111-4111-8111-111111111111';
  const safe = lessonMarkup(`<img src="cove-asset:${id}" alt="diagram" onerror="bad()" srcset="bad"><img src="javascript:bad()">`);
  expect(safe).toContain(`data-lesson-image="${id}"`);
  expect(safe).not.toMatch(/ src=|srcset|onerror|javascript|cove-asset:/);
});

it('prioritizes only the first private picture in each lesson body', () => {
  const id = '11111111-1111-4111-8111-111111111111';
  const html = lessonMarkup(`<img src="cove-asset:${id}"><img src="cove-asset:${id}" fetchpriority="high">`, {
    images: { kind: 'exercise', academyId: id, materialId: id },
  });
  expect(html?.match(/fetchpriority="high"/g)).toHaveLength(1);
});

it.each(['png', 'jpeg', 'gif', 'webp', 'avif', 'bmp', 'svg+xml'])('keeps resolved %s lesson images', type => {
  const url = `data:image/${type};base64,AAAA`;
  expect(lessonMarkup(`<img src="${url}" alt="diagram">`)).toContain(`src="${url}"`);
});

it('keeps encoded markup and attribute quotes inert across serialization', () => {
  const result = lessonMarkup('<p>&lt;img src=x onerror=alert(1)&gt;</p>' +
    '<img alt="a&quot; onerror=&quot;bad()" src="data:text/html,ignored">' +
    '<a href="java&#x73;cript:bad()">text</a>');
  expect(result).toBe('<p>&lt;img src=x onerror=alert(1)&gt;</p>' +
    '<img translate="no" alt="a&quot; onerror=&quot;bad()"><a>text</a>');
});
