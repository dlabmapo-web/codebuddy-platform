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
