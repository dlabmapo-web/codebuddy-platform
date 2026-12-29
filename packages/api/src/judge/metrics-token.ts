import { timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";

const MIN_LENGTH = 32;

/**
 * The token that `/metrics` asks for: read from a file, or set directly.
 *
 * The file is made by a small container of its own (compose.production.yml)
 * and may appear after the grader has started, or be replaced. It is read for
 * each scrape, so that monitoring can never keep grading from starting. It wins
 * over a token set directly, because Prometheus reads the same file.
 */
export function metricsToken(secret?: string, path?: string): () => string | undefined {
  return () => {
    if (path) {
      try {
        const saved = readFileSync(path, "utf8").trim();
        if (saved.length >= MIN_LENGTH) return saved;
      } catch { /* Not there yet. */ }
    }
    return secret;
  };
}

export function bearerMatches(header: string | undefined, token: string): boolean {
  const expected = Buffer.from(`Bearer ${token}`), supplied = Buffer.from(header ?? "");
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}
