// @vitest-environment happy-dom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ProblemTranslation } from './problem-translation';

const locale = vi.hoisted(() => ({ language: 'en' }));
vi.mock('@/i18n', () => ({ useLayoutTranslation: () => ({ t: (key: string) => key, i18n: locale }) }));

let host: HTMLDivElement;
let root: Root;

const source = {
  description: '<p>문제 설명</p><pre>secret example</pre><p hidden>hidden text</p><img alt="image"/>',
  inputFormat: '두 수를 입력하세요.', outputFormat: '합을 출력하세요.', constraints: '공백을 넣지 마세요.',
};
const dialog = () => document.querySelector('[role="dialog"]')!;
async function click(label: string) {
  const button = Array.from(document.querySelectorAll('button')).find(b => b.textContent?.endsWith(label));
  expect(button).toBeDefined();
  await act(async () => button!.click());
}

beforeEach(() => {
  vi.stubGlobal('React', React);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  locale.language = 'en';
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

it.each(['en', 'vi'])('only sends instructions to the requested on-device %s translator', async language => {
  locale.language = language;
  const translate = vi.fn(async (text: string) => text.replace(/[가-힣]+/g, 'Translated'));
  const destroy = vi.fn();
  const create = vi.fn(async () => ({ translate, destroy }));
  vi.stubGlobal('Translator', { availability: async () => 'available', create });
  await act(async () => root.render(<ProblemTranslation {...source} />));
  await click('translation.translate');
  expect(create).not.toHaveBeenCalled();
  await click(language === 'vi' ? 'translation.vietnamese' : 'translation.english');
  expect(create).toHaveBeenCalledWith(expect.objectContaining({ sourceLanguage: 'ko', targetLanguage: language }));
  expect(translate.mock.calls.map(([line]) => line)).toEqual(['문제 설명', '두 수를 입력하세요.', '합을 출력하세요.', '공백을 넣지 마세요.']);
  expect(dialog().textContent).toContain('Translated Translated\n\nTranslated');
  expect(destroy).toHaveBeenCalledOnce();
  await click('translation.original');
  expect(dialog().textContent).toContain('문제 설명');
  expect(dialog().textContent).not.toContain('secret example');
});

it('preserves inline names while keeping code blocks and hidden text out of the dialog', async () => {
  const translate = vi.fn(async (text: string) => text.replace('호출', 'call'));
  const api = { availability: async () => 'available', create: async () => ({ translate, destroy: vi.fn() }) };
  vi.stubGlobal('Translator', api);
  await act(async () => root.render(<ProblemTranslation {...source}
    description="<p>호출 <code>print</code></p><pre><code>private</code></pre>" />));
  await click('translation.translate');
  expect(dialog().textContent).toContain('호출 print');
  await click('translation.english');
  expect(dialog().textContent).toContain('call print');
  expect(translate.mock.calls.flat().join('')).not.toMatch(/print|private/);
});

it('leaves the original available for copying when translation is unavailable', async () => {
  vi.stubGlobal('Translator', { availability: async () => 'unavailable' });
  await act(async () => root.render(<ProblemTranslation {...source} />));
  await click('translation.translate');
  await click('translation.english');
  expect(dialog().textContent).toContain('translation.unavailable');
  expect(dialog().textContent).toContain('translation.copy');
  expect(dialog().textContent).toContain('문제 설명');
});

it('handles browsers without a translator or clipboard access', async () => {
  vi.stubGlobal('Translator', undefined);
  await act(async () => root.render(<ProblemTranslation {...source} />));
  await click('translation.translate');
  expect(dialog().textContent).toContain('translation.unavailable');
  const write = vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new Error('denied'));
  try {
    await click('translation.copy');
    expect(dialog().textContent).toContain('workspace.copy_failed');
    expect(dialog().textContent).toContain('문제 설명');
  } finally {
    write.mockRestore();
  }
});

it('aborts pending work when the student moves to another problem', async () => {
  const create = vi.fn(({ signal }: { signal: AbortSignal }) =>
    new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason))));
  vi.stubGlobal('Translator', { availability: async () => 'downloadable', create });
  await act(async () => root.render(<ProblemTranslation key="first" {...source} />));
  await click('translation.translate');
  await click('translation.english');
  await act(async () => root.render(<ProblemTranslation key="second" {...source} />));
  expect(create.mock.calls[0][0].signal.aborted).toBe(true);
  expect(dialog()).toBeNull();
});
