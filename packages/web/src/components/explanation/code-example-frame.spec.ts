// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest';
import { enhanceCodeExamples } from './code-example-frame';
const labels = {
  copy: 'Copy code',
  copied: 'Copied',
  copyFailed: 'Copy failed',
  plainText: 'Plain text',
};
afterEach(() => {
  document.body.innerHTML = '';
  vi.useRealTimers();
  vi.doUnmock('./code-example-tokens');
});

it('colors the 14-line web practice file and keeps copy independent of the highlighter', async () => {
  const source = `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta http-equiv="X-UA-Compatible" content="IE=edge">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>Document</title>
</head>
<body>
    <div>
        Hello. HTML.
    </div>
</body>
</html>`;
  document.body.innerHTML = '<pre data-language="html" data-filename="01-02.html"><code></code></pre>';
  const code = document.querySelector('code')!;
  code.textContent = source;
  const write = vi.fn().mockResolvedValue(undefined);
  const dispose = enhanceCodeExamples(document, labels, write);
  enhanceCodeExamples(document, labels, write);
  expect(document.querySelectorAll('.cove-code-header')).toHaveLength(1);
  expect(document.querySelector('.cove-code-header')!.textContent).toBe('01-02.html · HTML');
  expect(document.querySelectorAll('button')).toHaveLength(1);
  expect(document.querySelector('.cove-code-numbers')!.textContent!.split('\n')).toHaveLength(14);
  document.querySelector('button')!.click();
  await vi.waitFor(() => expect(code.querySelector('.syntax-tag')?.textContent).toBe('html'));
  expect(code.querySelector('.syntax-attribute')?.textContent).toBe('lang');
  expect(code.querySelector('.syntax-string')?.textContent).toBe('"en"');
  expect(code.textContent).toBe(source);
  document.querySelector('button')!.click();
  expect(write.mock.calls).toEqual([[source], [source]]);
  dispose();
  expect(code.children).toHaveLength(0);
  expect(code.textContent).toBe(source);
});

it('resolves language metadata per block without guessing from filenames or rewriting existing markup', async () => {
  document.body.innerHTML = [
    '<pre data-language="html">&lt;h1&gt;Title&lt;/h1&gt;</pre>',
    '<pre><code data-language="css" class="language-html">p { color: blue }</code></pre>',
    '<pre><code class="sample language-javascript extra">const x = 1;</code></pre>',
    '<pre data-language="plaintext"><code class="language-html">&lt;p&gt;</code></pre>',
    '<pre data-language="unknown"><code data-language="html">&lt;p&gt;</code></pre>',
    '<pre data-filename="page.html">&lt;body&gt;</pre>',
    '<pre data-language="html"><code><span>&lt;div&gt;</span></code></pre>',
    '<code class="language-css">p { color: blue }</code>',
  ].join('');
  const dispose = enhanceCodeExamples(document, labels);
  await vi.dynamicImportSettled();
  expect(Array.from(document.querySelectorAll('.cove-code-header'), node => node.textContent))
    .toEqual(['HTML', 'CSS', 'JavaScript', 'Plain text', 'Plain text', 'page.html · Plain text', 'HTML']);
  const blocks = document.querySelectorAll('pre');
  expect(blocks[0].querySelector('.syntax-tag')?.textContent).toBe('h1');
  expect(blocks[1].querySelector('.syntax-attribute')?.textContent).toBe('color');
  expect(blocks[2].querySelector('.syntax-keyword')?.textContent).toBe('const');
  for (const block of Array.from(blocks).slice(3)) expect(block.querySelector('[class^="syntax-"]')).toBeNull();
  expect(blocks[6].querySelector('code')!.innerHTML).toBe('<span>&lt;div&gt;</span>');
  expect(document.querySelector('body > code span')).toBeNull();
  dispose();
});

it('skips the parser import for plain, oversized, corner-only and unsupported examples', async () => {
  const load = vi.fn();
  vi.doMock('./code-example-tokens', load);
  const oversized = '<p>'.repeat(17_000);
  document.body.innerHTML = '<pre>plain</pre><pre data-language="python">pass</pre><pre data-language="html"></pre>';
  document.querySelectorAll('pre')[2].textContent = oversized;
  const write = vi.fn().mockResolvedValue(undefined);
  const dispose = enhanceCodeExamples(document, labels, write);
  document.querySelectorAll('button')[2].click();
  expect(write).toHaveBeenCalledWith(oversized);
  dispose();
  document.body.innerHTML = '<pre data-language="html"><code>&lt;i&gt;</code></pre>';
  const remove = enhanceCodeExamples(document, { ...labels, corner: true });
  await vi.dynamicImportSettled();
  expect(load).not.toHaveBeenCalled();
  remove();
});

it('leaves copy and literal text usable when loading fails', async () => {
  vi.doMock('./code-example-tokens', () => { throw new Error('chunk unavailable'); });
  document.body.innerHTML = '<pre data-language="html"><code></code></pre>';
  const source = '\t<script>한글</script>\n\n<img src="x"> &amp;\n';
  const code = document.querySelector('code')!;
  code.textContent = source;
  const write = vi.fn().mockResolvedValue(undefined);
  const dispose = enhanceCodeExamples(document, labels, write);
  await vi.dynamicImportSettled();
  expect(code.textContent).toBe(source);
  expect(code.children).toHaveLength(0);
  document.querySelector('button')!.click();
  expect(write).toHaveBeenCalledWith(source);
  dispose();
});

it('cancels stale import callbacks across frame cleanup and restores the original text node', async () => {
  document.body.innerHTML = '<pre data-language="html"><code>&lt;p&gt;Hi&lt;/p&gt;</code></pre>';
  const code = document.querySelector('code')!;
  const original = code.firstChild;
  const dispose = enhanceCodeExamples(document, labels);
  dispose();
  await vi.dynamicImportSettled();
  expect(code.firstChild).toBe(original);
  const remove = enhanceCodeExamples(document, labels);
  await vi.dynamicImportSettled();
  expect(code.querySelectorAll('.syntax-tag')).toHaveLength(2);
  remove();
  expect(code.firstChild).toBe(original);
  expect(document.querySelector('.cove-code-example')).toBeNull();
});

it('copies exact source without the label or line numbers and enhances only once', async () => {
  document.body.innerHTML =
    '<pre data-language="python"><code>for i in range(3):\n    print(i)\n</code></pre>';
  const write = vi.fn().mockResolvedValue(undefined);
  const dispose = enhanceCodeExamples(document, labels, write);
  enhanceCodeExamples(document, labels, write);
  expect(document.querySelectorAll('section')).toHaveLength(1);
  expect(document.querySelector('.cove-code-header')?.textContent).toContain(
    'Python 3',
  );
  expect(document.querySelector('.cove-code-numbers')?.textContent).toBe(
    '1\n2\n3',
  );
  expect(document.querySelector('.cove-code-header button')).toBeNull();
  expect(document.querySelector('.cove-code-body .cove-copy-button--corner')).toBe(document.querySelector('button'));
  expect(document.querySelector('button svg')).toBeNull();
  document.querySelector('button')!.click();
  await vi.waitFor(() =>
    expect(document.querySelector('button')?.textContent).toBe('Copied'),
  );
  expect(write).toHaveBeenCalledExactlyOnceWith(
    'for i in range(3):\n    print(i)\n',
  );
  dispose();
  expect(document.querySelector('button')).toBeNull();
  const reattach = enhanceCodeExamples(document, labels, write);
  document.querySelector('button')!.click();
  await vi.waitFor(() => expect(write).toHaveBeenCalledTimes(2));
  reattach();
});
it('handles legacy code, unknown languages, literal markup, and clipboard failure', async () => {
  document.body.innerHTML =
    '<pre><code class="language-cpp">&lt;script&gt;hello&lt;/script&gt;</code></pre><pre data-language="unknown">x</pre>';
  const dispose = enhanceCodeExamples(
    document,
    labels,
    vi.fn().mockRejectedValue(new Error('denied')),
  );
  expect(document.querySelector('script')).toBeNull();
  expect(document.querySelector('code')?.textContent).toBe(
    '<script>hello</script>',
  );
  expect(
    document.querySelectorAll('.cove-code-header')[0].textContent,
  ).toContain('C++');
  expect(
    document.querySelectorAll('.cove-code-header')[1].textContent,
  ).toContain('Plain text');
  document.querySelector('button')!.click();
  await vi.waitFor(() =>
    expect(document.querySelector('button')?.textContent).toBe('Copy failed'),
  );
  dispose();
});

it('displays the file label beside its language without adding the label to copied code', async () => {
  document.body.innerHTML = '<pre data-language="html" data-filename="index.html"><code>&lt;h1&gt;Hello&lt;/h1&gt;</code></pre>';
  const write = vi.fn().mockResolvedValue(undefined);
  enhanceCodeExamples(document, labels, write);
  expect(document.querySelector('.cove-code-header')?.textContent).toContain('index.html · HTML');
  document.querySelector('button')!.click();
  await vi.waitFor(() => expect(write).toHaveBeenCalledWith('<h1>Hello</h1>'));
});

it('adds a corner copy button without changing the authored code block or adding a header', async () => {
  document.body.innerHTML =
    '<pre class="language-python"><code><span>if ready:</span>\n    print(100)\n</code></pre>';
  const pre = document.querySelector('pre')!;
  const write = vi.fn().mockResolvedValue(undefined);
  const dispose = enhanceCodeExamples(document, { ...labels, copy: 'Copy', corner: true }, write);
  const wrapper = document.querySelector('.cove-code-example--corner');
  expect(wrapper?.firstElementChild).toBe(pre);
  expect(pre.className).toBe('language-python');
  expect(pre.querySelector('span')?.textContent).toBe('if ready:');
  expect(wrapper?.querySelector('.cove-code-header, .cove-code-numbers')).toBeNull();
  expect(wrapper?.querySelector('.cove-copy-button--corner')).not.toBeNull();
  (wrapper?.querySelector('button') as HTMLButtonElement).click();
  await vi.waitFor(() => expect(write).toHaveBeenCalledExactlyOnceWith('if ready:\n    print(100)\n'));
  dispose();
  expect(document.body.firstElementChild).toBe(pre);
  expect(document.querySelector('button')).toBeNull();
});

it('keeps the entire enhanced example out of page translation in both layouts', async () => {
  for (const mode of [labels, { ...labels, corner: true as const }]) {
    document.body.innerHTML = '<pre data-language="html"><code>안녕</code></pre>';
    const dispose = enhanceCodeExamples(document, mode);
    enhanceCodeExamples(document, mode);
    await vi.dynamicImportSettled();
    expect(document.querySelector('.cove-code-example')?.getAttribute('translate')).toBe('no');
    expect(document.querySelectorAll('.cove-code-example')).toHaveLength(1);
    dispose();
  }
});
