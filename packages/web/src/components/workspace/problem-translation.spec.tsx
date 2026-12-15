// @vitest-environment happy-dom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import en from '@cove/i18n/locales/en/learning-help.json';
import ko from '@cove/i18n/locales/ko/learning-help.json';
import viHelp from '@cove/i18n/locales/vi/learning-help.json';
import { PageTranslationsProvider } from '@/i18n/page-translations-provider';
import { exerciseNamespaces } from '@/i18n/namespaces';
import { ProblemTranslation } from './problem-translation';

vi.mock('@/i18n', () => ({ useLayoutTranslation: () => ({ t: (key: string) => key }) }));

const help = { en, ko, vi: viHelp };
function renderExercise(child: React.ReactNode, locale: keyof typeof help = 'en') {
  const resources = { [locale]: { 'learning-help': help[locale] } };
  return act(async () => root.render(
    <PageTranslationsProvider locale={locale} namespaces={exerciseNamespaces} resources={resources}>
      {child}
    </PageTranslationsProvider>,
  ));
}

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
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

it.each(['en', 'vi', 'ko'] as const)('uses the exercise page labels and translation target for %s', async language => {
  expect(exerciseNamespaces).toContain('learning-help');
  const labels = help[language].translation;
  const target = language === 'vi' ? 'vi' : 'en';
  const translate = vi.fn(async (text: string) => text.replace(/[가-힣]+/g, 'Translated'));
  const destroy = vi.fn();
  const create = vi.fn(async () => ({ translate, destroy }));
  vi.stubGlobal('Translator', { availability: async () => 'available', create });
  await renderExercise(<ProblemTranslation {...source} />, language);
  await click(labels.translate);
  expect(create).not.toHaveBeenCalled();
  await click(target === 'vi' ? labels.vietnamese : labels.english);
  expect(create).toHaveBeenCalledWith(expect.objectContaining({ sourceLanguage: 'ko', targetLanguage: target }));
  expect(translate.mock.calls.map(([line]) => line)).toEqual(['문제 설명', '두 수를 입력하세요.', '합을 출력하세요.', '공백을 넣지 마세요.']);
  expect(dialog().textContent).toContain('Translated Translated\n\nTranslated');
  expect(destroy).toHaveBeenCalledOnce();
  await click(labels.original);
  expect(dialog().textContent).toContain('문제 설명');
  expect(dialog().textContent).not.toContain('secret example');
});

it('preserves inline names while keeping code blocks and hidden text out of the dialog', async () => {
  const translate = vi.fn(async (text: string) => text.replace('호출', 'call'));
  const api = { availability: async () => 'available', create: async () => ({ translate, destroy: vi.fn() }) };
  vi.stubGlobal('Translator', api);
  await renderExercise(<ProblemTranslation {...source}
    description="<p>호출 <code>print</code></p><pre><code>private</code></pre>" />);
  await click(en.translation.translate);
  expect(dialog().textContent).toContain('호출 print');
  await click(en.translation.english);
  expect(dialog().textContent).toContain('call print');
  expect(translate.mock.calls.flat().join('')).not.toMatch(/print|private/);
});

it('leaves the original available for copying when translation is unavailable', async () => {
  vi.stubGlobal('Translator', { availability: async () => 'unavailable' });
  await renderExercise(<ProblemTranslation {...source} />);
  await click(en.translation.translate);
  await click(en.translation.english);
  expect(dialog().textContent).toContain(en.translation.unavailable);
  expect(dialog().textContent).toContain(en.translation.copy);
  expect(dialog().textContent).toContain('문제 설명');
});

it('handles browsers without a translator or clipboard access', async () => {
  vi.stubGlobal('Translator', undefined);
  await renderExercise(<ProblemTranslation {...source} />);
  await click(en.translation.translate);
  expect(dialog().textContent).toContain(en.translation.unavailable);
  const write = vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new Error('denied'));
  try {
    await click(en.translation.copy);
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
  await renderExercise(<ProblemTranslation key="first" {...source} />);
  await click(en.translation.translate);
  await click(en.translation.english);
  await renderExercise(<ProblemTranslation key="second" {...source} />);
  expect(create.mock.calls[0][0].signal.aborted).toBe(true);
  expect(dialog()).toBeNull();
});
