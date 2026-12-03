import { describe, expect, it } from 'vitest';

import { initTranslations } from './init-translations';

describe('initTranslations formatters', () => {
  it('registers Cove date, number, and percent formatters', async () => {
    const { i18n } = await initTranslations('ko', ['common'], undefined, {
      ko: {
        common: {
          summary:
            '{{date, date}} · {{count, number}} · {{ratio, percent}}',
        },
      },
    });

    expect(
      i18n.t('summary' as never, {
        date: '2026-07-24T06:40:00.000Z',
        count: 1204,
        ratio: 0.24,
      }),
    ).toBe('2026년 7월 24일 · 1,204 · 24%');
  });

  it('loads Vietnamese plurals and English fallback without loading Korean', async () => {
    const { i18n, resources } = await initTranslations('vi', ['common', 'learn']);
    expect(Object.keys(resources).sort()).toEqual(['en', 'vi']);
    expect(i18n.t('language.label')).toBe('Ngôn ngữ');
    for (const count of [0, 1, 2]) {
      expect(i18n.t('pagination.rows', { count })).toBe(`${count} dòng`);
    }
    expect(i18n.t('learn:classes.course_count', { count: 0 })).toBe('Chưa có khóa học');
    i18n.removeResourceBundle('vi', 'common');
    expect(i18n.t('language.label')).toBe('Language');
  });
});
