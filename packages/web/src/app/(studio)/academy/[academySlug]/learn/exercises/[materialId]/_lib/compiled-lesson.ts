import { buildErrorFocus, compiledSyntaxIssue, decodeFileBundle, type CompiledLanguage } from '@cove/shared';
import { sourceFileName } from '@/lib/workspace/exercise-language';

export function compiledLesson(language: CompiledLanguage, code: string, diagnostics: string, project: boolean) {
  const issue = compiledSyntaxIssue(language, diagnostics);
  if (!issue) return null;
  const { file, line, column, category } = issue;
  // Never use a basename or take an excerpt from the serialized bundle.
  const source = project
    ? decodeFileBundle(code)?.find(entry => entry.path === file)?.content
    : file === sourceFileName(language) ? code : undefined;
  if (!source) return null;
  const raw = source.split(/\r\n?|\n/)[line - 1];
  if (raw === undefined) return null;
  // Compiler display columns, Monaco UTF-16 offsets and tab stops can differ.
  const exact = column > 0 && column <= raw.length + 1 && /^[ -~]*$/.test(raw.slice(0, column - 1));
  const focus = buildErrorFocus(source, line, exact ? column : null);
  if (!focus) return null;
  const examples = {
    expression: 'int total = 2 + 3;',
    statement: 'int n = 2;\nn = n + 1;',
    openParenthesis: 'if (count > 0) {\n    count--;\n}',
    bracket: 'int first = values[0];',
    unmatchedElse: 'if (n > 0) {\n    n--;\n} else {\n    n = 0;\n}',
    character: "char letter = 'A';",
    comment: '/* A short comment */',
    escape: "char newline = '\\n';",
    colon: 'int max = a > b ? a : b;',
    switchLabel: 'switch (n) {\n    case 1: break;\n    default: break;\n}',
    doWhile: 'do {\n    n--;\n} while (n > 0);',
    tryBlock: language === 'JAVA'
      ? 'try {\n    work();\n} catch (Exception e) {\n    e.printStackTrace();\n}'
      : 'try {\n    work();\n} catch (...) {\n    throw;\n}',
    symbol: null,
    extraBrace: 'if (count > 0) {\n    count--;\n}',
    syntax: null,
    statementPlacement: 'void show(int n) {\n    if (n > 0) {\n        System.out.println(n);\n    }\n}',
    identifier: 'int count = 3;',
    classBoundary: 'class Example {\n    int count = 3;\n}',
    semicolon: 'int count = 3;',
    parenthesis: 'if (count > 0) {\n    count--;\n}',
    string: language === 'JAVA' ? 'String name = "Cove";' : 'char name[] = "Cove";',
    brace: 'if (count > 0) {\n    count--;\n}',
    unfinished: 'if (count > 0) {\n    count--;\n}',
  };
  return { file, focus, category, example: examples[category] };
}
