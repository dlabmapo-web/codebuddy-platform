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
    case "illegal start of expression": return "expression";
    case "illegal start of statement":
    case "not a statement": return "statement";
    case "'(' expected": return "openParenthesis";
    case "']' expected": return "bracket";
    case "'else' without 'if'": return "unmatchedElse";
    case "unclosed character literal":
    case "empty character literal": return "character";
    case "unclosed comment": return "comment";
    case "illegal escape character": return "escape";
    case ": or -> expected":
    case ": expected":
    case "':' expected": return "colon";
    case "orphaned default":
    case "orphaned case": return "switchLabel";
    case "while expected": return "doWhile";
    case "'try' without 'catch', 'finally' or resource declarations":
    case "'finally' without 'try'":
    case "'catch' without 'try'": return "tryBlock";
  }
  if (message.startsWith("illegal character:")) return "symbol";
  // Other parser diagnostics can vary by compiler version. Keep the location
  // and original message without suggesting an unverified replacement.
  if (/^(?:'.+'|<[^>]+>|[a-z]+(?: or [a-z]+)?) expected$/.test(message) ||
      /^(?:illegal start of |invalid method declaration|unclosed |malformed |illegal unicode escape)/.test(message)) {
    return "syntax";
  }
  return null;
}

function gccLesson(message: string) {
  if (/^expected (?:',' or )?';' (?:before |at end of input$)/.test(message)) return "semicolon";
  if (/^expected '\)' (?:before |at end of input$)/.test(message)) return "parenthesis";
  if (message === 'missing terminating " character') return "string";
  if (message === "expected '}' at end of input") return "brace";
  if (message === "expected declaration or statement at end of input") return "unfinished";
  if (/^expected (?:primary-)?expression (?:before |at end of input)/.test(message)) return "expression";
  if (message.startsWith("expected statement before ")) return "statement";
  if (message.startsWith("expected '(' before ")) return "openParenthesis";
  if (message.startsWith("expected ']' before ")) return "bracket";
  if (message.startsWith("expected ':' ")) return "colon";
  if (message.startsWith("expected 'while' before ")) return "doWhile";
  if (message.startsWith("expected 'catch' before ")) return "tryBlock";
  if (message === "'else' without a previous 'if'") return "unmatchedElse";
  if (message === "missing terminating ' character" || message === "empty character constant") return "character";
  if (message === "unterminated comment") return "comment";
  if (message.startsWith("stray ") && message.endsWith(" in program")) return "symbol";
  if (/^(?:case|default) label.*not within a switch statement$/.test(message)) return "switchLabel";
  if (message === "expected identifier or '(' before '}' token" ||
      message === "expected declaration before '}' token") return "extraBrace";
  if (/^expected (?:identifier|unqualified-id) before /.test(message)) return "identifier";
  if (/^(?:expected |unexpected |unterminated |invalid suffix |too many decimal points|exponent has no digits)/.test(message)) return "syntax";
  return null;
}
