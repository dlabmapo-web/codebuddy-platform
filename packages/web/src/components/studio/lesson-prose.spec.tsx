// @vitest-environment happy-dom
import { act } from 'react';
import { hydrateRoot, type Root } from 'react-dom/client';
import { expect, it, vi } from 'vitest';

import { lessonProse } from './lesson-prose';

it('hydrates a pretranslated question without replacing the answer and replaces only changed prose', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  // Chrome may already have wrapped a React text node before the app starts.
  host.innerHTML = '<span translate="yes"><font><font>Which language?</font></font></span><textarea></textarea>';
  const field = host.querySelector('textarea')!;
  field.value = 'Python';
  const content = (question: string) => <><span key={question} {...lessonProse(true)}>{question}</span><textarea /></>;
  const recovery = vi.fn();
  let root!: Root;
  try {
    await act(async () => {
      root = hydrateRoot(host, content('어떤 언어인가요?'), { onRecoverableError: recovery });
    });
    expect(recovery).not.toHaveBeenCalled();
    expect(host.querySelector('span')?.textContent).toBe('Which language?');
    await act(async () => root.render(content('다음 문제')));
    expect(host.querySelector('span')?.textContent).toBe('다음 문제');
    expect(host.querySelector('textarea')).toBe(field);
    expect(field.value).toBe('Python');
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});
