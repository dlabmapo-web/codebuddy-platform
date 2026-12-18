import type { CompiledLanguage } from "./source-files.js";
import { parseGccDiagnostics } from "./gcc-diagnostics.js";

/** Only classify the primary error. Recovery diagnostics often describe a
 * different problem caused by the first one. Keep unfamiliar output verbatim. */
export function compiledSyntaxIssue(language: CompiledLanguage, diagnostics: string) {
  const first = parseGccDiagnostics(diagnostics).find(item => item.severity === "error");
  if (!first || first.line < 1) return null;
  const message = first.message.trim().replace(/[‘’]/g, "'");
  const category = language === "JAVA" ? javaLesson(message) : gccLesson(message);
  return category ? { ...first, category } as const : null;
}

function javaLesson(message: string) {
  switch (message) {
    case "';' expected": return "semicolon";
    case "')' expected": return "parenthesis";
    case "unclosed string literal": return "string";
    case "reached end of file while parsing": return "unfinished";
    case "illegal start of type": return "statementPlacement";
    case "<identifier> expected": return "identifier";
    case "class, interface, or enum expected":
    case "class, interface, enum, or record expected": return "classBoundary";
    default: return null;
  }
}

function gccLesson(message: string) {
  if (/^expected (?:',' or )?';' (?:before |at end of input$)/.test(message)) return "semicolon";
  if (/^expected '\)' (?:before |at end of input$)/.test(message)) return "parenthesis";
  if (message === 'missing terminating " character') return "string";
  if (message === "expected '}' at end of input") return "brace";
  if (message === "expected declaration or statement at end of input") return "unfinished";
  return null;
}
