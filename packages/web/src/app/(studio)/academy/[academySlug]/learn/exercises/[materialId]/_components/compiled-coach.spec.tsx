import { createInstance } from 'i18next';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { I18nextProvider } from 'react-i18next';
import { expect, it } from 'vitest';

import { compiledLesson } from '../_lib/compiled-lesson';
import { CompiledCoachPanel } from './error-coach-panel';

it.each([
  ['en', 'Check the semicolon'],
  ['ko', '세미콜론을 확인해 보세요'],
  ['vi', 'Kiểm tra dấu chấm phẩy'],
])('renders a translated %s lesson with escaped source and a location button', async (locale, title) => {
  const i18n = createInstance();
  const lessons = (await import(`@cove/i18n/locales/${locale}/compiled-errors.json`)).default;
  const labels = (await import(`@cove/i18n/locales/${locale}/python-errors.json`)).default;
  await i18n.init({ lng: locale, resources: { [locale]: { 'compiled-errors': lessons, 'python-errors': labels } } });
  const issue = compiledLesson('C', 'int n = 3 // <script>\nreturn n;', "main.c:2:1: error: expected ';' before 'return'", false);
  const html = renderToStaticMarkup(
    <I18nextProvider i18n={i18n}>
      <CompiledCoachPanel issue={issue!} onReveal={() => {}} />
    </I18nextProvider>,
  );
  expect(html).toContain(title);
  expect(html).toContain('<button');
  expect(html).toContain('main.c');
  expect(html).toContain('&lt;script&gt;');
  expect(html).toContain('int count = 3;');
  expect(html).not.toContain('coach.');
});
