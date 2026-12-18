import { describe, expect, it } from 'vitest';
import { courseLanguageSchema, exerciseLanguagesFor, defaultExerciseLanguage, isCompiledLanguage, isProjectLanguage, isGccLanguage } from './language.js';
describe('course languages', () => {
  it('keeps Java separate from GCC', () => {
    expect(exerciseLanguagesFor('JAVA')).toEqual(['JAVA']);
    expect(defaultExerciseLanguage('JAVA')).toBe('JAVA');
    expect(isProjectLanguage('JAVA')).toBe(true);
    expect(isCompiledLanguage('JAVA')).toBe(true);
    expect(isGccLanguage('JAVA')).toBe(false);
  });
  it('supports web courses without an executable language', () => { expect(courseLanguageSchema.parse('WEB')).toBe('WEB'); expect(exerciseLanguagesFor('WEB')).toEqual([]); });
  it('preserves programming families and their defaults', () => { expect(exerciseLanguagesFor('PYTHON')).toEqual(['PYTHON']); expect(exerciseLanguagesFor('C_CPP')).toEqual(['C','CPP']); expect(defaultExerciseLanguage('PYTHON')).toBe('PYTHON'); expect(defaultExerciseLanguage('C_CPP')).toBe('C'); });
});

it('routes Arduino to a project without entering host GCC', () => {
  expect(courseLanguageSchema.parse('ARDUINO')).toBe('ARDUINO');
  expect(exerciseLanguagesFor('ARDUINO')).toEqual(['ARDUINO']);
  expect(defaultExerciseLanguage('ARDUINO')).toBe('ARDUINO');
  expect(isProjectLanguage('ARDUINO')).toBe(true);
  expect(isCompiledLanguage('ARDUINO')).toBe(false);
});
