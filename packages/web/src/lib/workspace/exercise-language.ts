import { compiledStarterTemplates, decodeFileBundle, isCompiledLanguage, isCompiledSource, parseGccDiagnostics, type CompiledLanguage, type ExerciseLanguage, type LearnerProject } from '@cove/shared';

import type { MonacoCodeEditor } from '@/lib/monitoring/yjs-monaco';

/** Accepts a stored language string too; anything unknown reads as Python. */
export function monacoLanguageFor(language: ExerciseLanguage | string | undefined): 'python' | 'c' | 'cpp' | 'java' {
  if (language === 'JAVA') return 'java';
  return language === 'C' ? 'c' : language === 'CPP' || language === 'ARDUINO' ? 'cpp' : 'python';
}

/** The editor header's label key, in the `learn` and `content` namespaces. */
export function languageLabelKey(language: ExerciseLanguage | string | undefined): 'language_python' | 'language_c' | 'language_cpp' | 'language_arduino' | 'language_java' {
  if (language === 'JAVA') return 'language_java';
  if (language === 'ARDUINO') return 'language_arduino';
  return language === 'C' ? 'language_c' : language === 'CPP' ? 'language_cpp' : 'language_python';
}

/** The source file the native compiler is given. */
export function sourceFileName(language: ExerciseLanguage | undefined): string {
  if (language === 'JAVA') return 'Main.java';
  if (language === 'ARDUINO') return 'sketch.ino';
  return language === 'C' ? 'main.c' : language === 'CPP' ? 'main.cpp' : 'main.py';
}

/**
 * The command a Run banner shows, as Elice's runner script reads. A
 * multi-file exercise names the files it compiles: the author's compiled
 * files, then the learner's own when the problem compiles them.
 */
export function runCommandFor(
  language: ExerciseLanguage | undefined,
  project?: { project: LearnerProject; code: string } | null,
): string {
  if (language === 'ARDUINO') return 'arduino-cli compile';
  if (project && language && isCompiledLanguage(language)) {
    const authored = new Set(project.project.files.map((file) => file.path));
    const sources = [
      ...project.project.files.filter((file) => file.compiled).map((file) => file.path),
      ...(project.project.includeLearnerSources
        ? (decodeFileBundle(project.code) ?? [])
          .map((file) => file.path)
          .filter((path) => !authored.has(path) && isCompiledSource(path, language))
        : []),
    ];
    return projectCommand(language, sources);
  }
  if (language === 'JAVA') return projectCommand(language, ['Main.java']);
  return language === 'C'
    ? 'gcc main.c -o main && ./main'
    : language === 'CPP'
      ? 'g++ main.cpp -o main && ./main'
      : 'python solution.py';
}

export function projectCommand(language: CompiledLanguage, sources: string[], includeOwn = false): string {
  const files = sources.join(' ') + (includeOwn ? ' …' : '');
  return language === 'JAVA'
    ? `javac --release 8 -encoding UTF-8 -proc:none ${files} && java Main`
    : `${language === 'C' ? 'gcc' : 'g++'} ${files} -o main && ./main`;
}

export { compiledStarterTemplates };

/**
 * The starter code to keep or replace when an author changes language: an
 * empty starter, or one still equal to a template, becomes the new
 * language's template; anything an author wrote stays.
 */
export function starterAfterLanguageChange(starter: string, next: ExerciseLanguage): string {
  const isTemplate = !starter.trim() || Object.values(compiledStarterTemplates).includes(starter as never);
  if (!isTemplate) return starter;
  return isCompiledLanguage(next) ? compiledStarterTemplates[next] : '';
}

/**
 * Located compiler messages as editor marks: errors red, warnings amber. The
 * terminal keeps the full text; this connects it to the lines it names.
 * Returns its own removal, like `markErrorLine`.
 */
export function markCompileDiagnostics(editor: MonacoCodeEditor, diagnostics: string | null): () => void {
  let decorations: string[] = [];
  const clear = () => {
    decorations = editor.deltaDecorations(decorations, []);
  };
  if (!diagnostics) return clear;
  const lineCount = editor.getModel()?.getLineCount() ?? 1;
  const marks = parseGccDiagnostics(diagnostics).filter((item) => item.severity !== 'note');
  const first = marks.find(item => item.severity === 'error' && item.file === 'Main.java');
  if (first) {
    const position = editor.getModel()?.validatePosition({ lineNumber: first.line, column: first.column });
    if (position) {
      editor.setPosition(position);
      editor.revealPositionInCenterIfOutsideViewport(position);
    }
  }
  decorations = editor.deltaDecorations(
    decorations,
    marks.map((item) => {
      const line = Math.min(Math.max(1, item.line), lineCount);
      const error = item.severity === 'error';
      return {
        range: { startLineNumber: line, startColumn: 1, endLineNumber: line, endColumn: 1 },
        options: {
          isWholeLine: true,
          className: error ? 'cove-error-line' : 'cove-warning-line',
          glyphMarginClassName: error ? 'cove-error-glyph' : 'cove-warning-glyph',
          glyphMarginHoverMessage: { value: `${item.line}:${item.column} ${item.message}` },
        },
      };
    }),
  );
  return clear;
}
