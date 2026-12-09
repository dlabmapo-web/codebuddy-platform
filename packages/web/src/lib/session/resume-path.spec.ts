import { describe, expect, it } from 'vitest';
import {
  isDocumentRequest,
  resumeHref,
  resumeTarget,
  returnPathAllowed,
  safeReturnPath,
} from './resume-path';

describe('safeReturnPath', () => {
  it('keeps a same-origin learning path', () => {
    expect(safeReturnPath('/academy/a/learn/exercises/b')).toBe(
      '/academy/a/learn/exercises/b',
    );
  });

  it('drops the query, where a token or an answer would be', () => {
    expect(safeReturnPath('/learn/exercises/b?submission=secret')).toBe(
      '/learn/exercises/b',
    );
  });

  it('refuses anything that could leave the origin', () => {
    expect(safeReturnPath('/\\evil.example.com/phish')).toBeNull();
    expect(safeReturnPath('/\n/evil.example.com/phish')).toBeNull();
    expect(safeReturnPath('/\t/evil.example.com/phish')).toBeNull();
    expect(safeReturnPath('//evil.example.com/phish')).toBeNull();
    expect(safeReturnPath('https://evil.example.com')).toBeNull();
    expect(safeReturnPath('javascript:alert(1)')).toBeNull();
  });
});

describe('safeReturnPath with keepQuery', () => {
  it('keeps the query, so a page reopens on the same class', () => {
    expect(safeReturnPath('/academy/a/learn/exercises/b?classId=c', { keepQuery: true })).toBe(
      '/academy/a/learn/exercises/b?classId=c',
    );
  });

  it('drops the fragment', () => {
    expect(safeReturnPath('/academy/a/learn?x=1#top', { keepQuery: true })).toBe('/academy/a/learn?x=1');
  });

  it('refuses a path longer than 1,024 characters', () => {
    expect(safeReturnPath(`/academy/a/${'x'.repeat(1100)}`, { keepQuery: true })).toBeNull();
  });
});

describe('resumeTarget', () => {
  it.each([
    '/academy/dlab-mapo/learn/exercises/7bf88619-159c-4a24-abee-211954ce1ab3',
    '/academy/dlab-mapo',
    '/academy/dlab-mapo?tab=1',
    '/admin',
    '/admin/academies',
    '/account',
    '/account?from=console',
    '/studio/academies/20000000-0000-4000-8000-000000000001/content',
  ])('accepts %s', (path) => {
    expect(resumeTarget(path)).toBe(path);
  });

  it.each([
    null,
    '',
    '/',
    '/login',
    '/welcome',
    '/administrator',
    '/accounts',
    '/auth/resume',
    '/sso/start',
    '//evil.example/academy/a',
    '/\\evil.example',
    'https://evil.example/academy/a',
    '/academy/Bad_Slug/x',
  ])('refuses %s', (path) => {
    expect(resumeTarget(path)).toBeNull();
  });
});

describe('resumeHref', () => {
  it('carries the page, encoded', () => {
    expect(resumeHref('/academy/a/learn?classId=c')).toBe(
      '/auth/resume?to=%2Facademy%2Fa%2Flearn%3FclassId%3Dc',
    );
  });

  it('carries nothing it would refuse', () => {
    expect(resumeHref('//evil.example')).toBe('/auth/resume');
    expect(resumeHref(null)).toBe('/auth/resume');
  });
});

describe('returnPathAllowed', () => {
  const account = (overrides: Partial<{ platformRole: string; status: string }> = {}) => ({
    user: {
      platformRole: overrides.platformRole ?? 'USER',
      memberships: [{
        status: overrides.status ?? 'ACTIVE',
        academy: { id: '20000000-0000-4000-8000-000000000001', slug: 'mapo' },
      }],
    },
  }) as unknown as Parameters<typeof returnPathAllowed>[1];

  it('allows a page in an academy the account is active in', () => {
    expect(returnPathAllowed('/academy/mapo/learn/courses', account())).toBe(true);
  });

  it('refuses a page in another academy', () => {
    expect(returnPathAllowed('/academy/gangnam/learn/courses', account())).toBe(false);
  });

  it('refuses an academy whose membership is not active', () => {
    expect(returnPathAllowed('/academy/mapo/learn/courses', account({ status: 'PENDING' }))).toBe(false);
  });

  it('allows a legacy link into the account\'s own academy', () => {
    expect(
      returnPathAllowed('/studio/academies/20000000-0000-4000-8000-000000000001', account()),
    ).toBe(true);
  });

  it('allows the console to a platform admin only', () => {
    expect(returnPathAllowed('/admin/academies', account({ platformRole: 'ADMIN' }))).toBe(true);
    expect(returnPathAllowed('/admin/academies', account())).toBe(false);
  });

  it('allows My Page to anyone', () => {
    expect(returnPathAllowed('/account', account())).toBe(true);
  });
});

describe('isDocumentRequest', () => {
  it('is a document load by Fetch Metadata', () => {
    expect(isDocumentRequest(new Headers({ 'sec-fetch-dest': 'document' }))).toBe(true);
  });

  it('is not a router fetch or a prefetch', () => {
    expect(isDocumentRequest(new Headers({ 'sec-fetch-dest': 'empty', rsc: '1' }))).toBe(false);
    expect(isDocumentRequest(new Headers({ 'sec-fetch-dest': 'iframe' }))).toBe(false);
  });

  it('falls back to the router header without Fetch Metadata', () => {
    expect(isDocumentRequest(new Headers())).toBe(true);
    expect(isDocumentRequest(new Headers({ rsc: '1' }))).toBe(false);
  });
});
