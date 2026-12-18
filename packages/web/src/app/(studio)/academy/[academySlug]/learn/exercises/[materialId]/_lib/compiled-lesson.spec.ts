import { encodeFileBundle } from '@cove/shared';
import { expect, it } from 'vitest';
import { compiledLesson } from './compiled-lesson';

const code = encodeFileBundle([
  { path: 'Helper.java', content: 'wrong file' },
  { path: 'lib/Helper.java', content: 'class Helper {\r\nint n = 4\r\n}' },
]);
it('uses the exact project path and supports a caret after the last character', () => {
  const lesson = compiledLesson('JAVA', code, './lib/Helper.java:2:10: error: \';\' expected', true);
  expect(lesson?.focus.caretColumn).toBe(9);
  expect(lesson?.focus.lines[1]?.text).toBe('int n = 4');
  expect(lesson?.file).toBe('lib/Helper.java');
});
it.each(['Hidden.java:1:1', 'lib/Helper.java:5:1', '/tmp/Helper.java:1:1'])('omits an unavailable location %s', location => {
  expect(compiledLesson('JAVA', code, location + ": error: ';' expected", true)).toBeNull();
});
it.each([['\tint i', 11], ['int 한글', 5 + 3], ['int i', 0], ['int i', 120]])('omits uncertain columns in %s', (text, column) => {
  expect(compiledLesson('C', String(text), `main.c:1:${column}: error: expected ';' before '}' token`, false)?.focus.caretColumn).toBeNull();
});
it('does not jump into a different file for plain source', () => {
  expect(compiledLesson('CPP', 'int a', "calc.h:1:6: error: expected ';' at end of input", false)).toBeNull();
});

it('focuses the first Java statement outside a method in a single-file draft', () => {
  const source = [...Array(15).fill(''), '    }', '        if (c > max) {', '            max = c;', '        }'].join('\n');
  const lesson = compiledLesson('JAVA', source, [
    'Main.java:17:9: error: illegal start of type',
    'Main.java:17:14: error: <identifier> expected',
  ].join('\n'), false);
  expect(lesson).toMatchObject({ file: 'Main.java', category: 'statementPlacement', focus: { caretColumn: 8 } });
  expect(lesson?.focus.lines.some(line => line.text.includes('if (c > max)'))).toBe(true);
  expect(lesson?.example).toContain('\n    if (n > 0)');
});

it('keeps a usable location without inventing an example for unfamiliar parser errors', () => {
  const lesson = compiledLesson('JAVA', 'class Main', "Main.java:1:11: error: '{' expected", false);
  expect(lesson).toMatchObject({ category: 'syntax', example: null, focus: { lineNo: 1 } });
});

it('displays an escape sequence literally in the example', () => {
  const lesson = compiledLesson('JAVA', "char x = '\\q';", 'Main.java:1:12: error: illegal escape character', false);
  expect(lesson?.example).toBe("char newline = '\\n';");
});
