import { beforeEach, describe, expect, it, vi } from 'vitest';

const mock = vi.hoisted(() => ({ cookies: vi.fn(), headers: vi.fn(), academy: vi.fn() }));
vi.mock('next/headers', () => ({ cookies: mock.cookies, headers: mock.headers }));
vi.mock('@/lib/academy-route', () => ({ resolveAcademyOrLobbyRoute: mock.academy }));

import { academyLocaleCookie } from '../studio-locales';
import { academyLocaleHeader } from './academy-locale-header';
import { getAcademyLocalePolicy, getLocale, negotiateBaseLocale, readAcademyLocalePolicy } from './get-locale';

describe('academy-scoped Studio language', () => {
  const academyId = '00000000-0000-4000-8000-000000000001';
  const scoped = academyLocaleCookie(academyId);
  beforeEach(() => {
    vi.resetAllMocks();
    mock.cookies.mockResolvedValue({ get: (name: string) => name === scoped ? { value: 'vi' } : { value: 'en' } });
    mock.headers.mockResolvedValue(new Headers({ 'accept-language': 'vi-VN' }));
  });

  it('keeps base preferences and ignores an old global Vietnamese choice', () => {
    expect(negotiateBaseLocale('vi', 'vi-VN, en-US;q=0.9')).toBe('en');
    expect(negotiateBaseLocale(undefined, 'vi-VN')).toBe('ko');
    expect(negotiateBaseLocale('en', 'ko-KR')).toBe('en');
  });

  it('never consults academy access on an unscoped page', async () => {
    await expect(getLocale()).resolves.toBe('en');
    expect(mock.academy).not.toHaveBeenCalled();
  });

  it('uses the route handler’s authorized academy without looking it up again', async () => {
    await expect(readAcademyLocalePolicy(Promise.resolve({ academyId, vietnameseEnabled: true })))
      .resolves.toEqual({ locale: 'vi', vietnameseAcademyId: academyId });
    expect(mock.academy).not.toHaveBeenCalled();
  });

  it('honors the cookie only at that authorized enabled academy', async () => {
    mock.academy.mockResolvedValueOnce({ academyId, vietnameseEnabled: true })
      .mockResolvedValueOnce({ academyId: 'other', vietnameseEnabled: true })
      .mockResolvedValueOnce({ academyId, vietnameseEnabled: false }).mockResolvedValueOnce(null);
    mock.headers.mockResolvedValue(new Headers({ [academyLocaleHeader]: 'dlab-mapo' }));
    await expect(getLocale()).resolves.toBe('vi');
    await expect(getAcademyLocalePolicy('other')).resolves.toMatchObject({ locale: 'en' });
    await expect(getAcademyLocalePolicy('disabled')).resolves.toEqual({ locale: 'en', vietnameseAcademyId: null });
    await expect(getAcademyLocalePolicy('denied')).resolves.toEqual({ locale: 'en', vietnameseAcademyId: null });
  });

  it('keeps the base language when the academy check fails rather than refuses', async () => {
    mock.academy.mockRejectedValueOnce(new Error('RATE_LIMITED'));
    mock.headers.mockResolvedValue(new Headers({ [academyLocaleHeader]: 'dlab-mapo' }));
    await expect(getLocale()).resolves.toBe('en');
  });
});
