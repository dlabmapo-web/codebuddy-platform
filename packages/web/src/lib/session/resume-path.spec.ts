import { describe, expect, it } from 'vitest';
import { safeReturnPath } from './resume-path';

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
