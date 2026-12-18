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
