import { describe, expect, it } from 'vitest';

import { previewDocument } from './rich-text-frame';
import { withAnonymousImageCors } from './rich-text-html';

describe('previewDocument', () => {
  it('declares the matching colour scheme in each theme', () => {
    // Without this the browser paints the frame's canvas white before any of
    // our rules apply, which is how a white slab ended up behind every problem
    // statement in dark mode.
    expect(previewDocument('<p>A</p>', 16, 'dark')).toContain(
      'color-scheme:dark',
    );
    expect(previewDocument('<p>A</p>', 16, 'light')).toContain(
      'color-scheme:light',
    );
  });

  it('keeps the frame transparent so the page shows through', () => {
    expect(previewDocument('<p>A</p>', 16, 'dark')).toContain(
      'html,body{margin:0;background:transparent}',
    );
  });

  it('draws body text light on dark and dark on light', () => {
    expect(previewDocument('<p>A</p>', 16, 'dark')).toContain('color:#e6e9ef');
    expect(previewDocument('<p>A</p>', 16, 'light')).toContain('color:#16181d');
  });

  it('defaults to light for callers that do not pass a theme', () => {
    expect(previewDocument('<p>A</p>')).toContain('color-scheme:light');
  });

  it('still carries the authored content through', () => {
    expect(previewDocument('<p>Echo the input</p>', 16, 'dark')).toContain(
      '<body><div id="cove-rich-text-root"><p>Echo the input</p></div></body>',
    );
  });

  it('reads at the size Elice uses for problem text and headings', () => {
    const shell = previewDocument('<p>A</p>');
    expect(shell).toMatch(/body\{[^}]*font-size:16px/);
    expect(shell).toContain('h1{font-size:1.75em}h2{font-size:1.5em}h3{font-size:1.25em}h4{font-size:1.125em}');
  });

  it('lets pictures flow with the text instead of taking a line each', () => {
    const imageRule = /(?:^|\n)img\{([^}]*)\}/.exec(previewDocument('<p><img src="a.png"><img src="b.png"></p>'))?.[1];
    expect(imageRule).toBeDefined();
    expect(imageRule).not.toContain('display:block');
    expect(imageRule).toContain('vertical-align:middle');
  });
});

describe('withAnonymousImageCors', () => {
  it('opts stored external images into CORS', () => {
    expect(withAnonymousImageCors('<p>Diagram</p><img src="https://assets.test/a.png">'))
      .toContain('<img crossorigin="anonymous" src="https://assets.test/a.png">');
  });

  it('does not duplicate an existing crossorigin attribute', () => {
    const html = '<img CROSSORIGIN="use-credentials" src="https://assets.test/a.png">';
    expect(withAnonymousImageCors(html)).toBe(html);
  });

  it('upgrades every image while leaving other markup unchanged', () => {
    expect(withAnonymousImageCors('<p>A</p><img src="a"><hr><img src="b" />'))
      .toBe(
        '<p>A</p><img crossorigin="anonymous" src="a"><hr><img crossorigin="anonymous" src="b" />',
      );
  });
});

it('includes literal exclusions before Chrome first sees an opted-in frame', () => {
  const body = '<p title="Display <code>">문제</p><PRE data-language="html"><code>&lt;div&gt;안녕&lt;/div&gt;\n</code></PRE><img src="x">';
  const shell = previewDocument(body, 0, 'light', true, true);
  expect(shell).toContain('<html translate="yes">');
  expect(shell).toContain('<div id="cove-rich-text-root" translate="yes">');
  expect(shell).toContain('<p title="Display <code>">문제</p>');
  expect(shell).toContain('<PRE translate="no" data-language="html"><code translate="no">&lt;div&gt;안녕&lt;/div&gt;\n</code></PRE>');
  expect(shell).toContain('<img translate="no" crossorigin="anonymous" src="x">');
});
