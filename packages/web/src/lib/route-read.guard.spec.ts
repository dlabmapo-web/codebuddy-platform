import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

import { describe, expect, it } from 'vitest';

/**
 * "Page not found" only for an answer, never for a failure.
 *
 * A read that swallows every error into `null` and then calls `notFound()`
 * tells a member their page does not exist whenever the API is slow, restarting
 * or rate-limited — the production bug of 2026-12-09. Server reads go through
 * `readOrAbsent`, `readOrRefuse` or `refuse` (`src/lib/route-read.ts`) instead.
 * This finds the shapes that bug took, so a new page cannot bring it back.
 */

const roots = ['src/app', 'src/components', 'src/lib'];

/** Files that may keep one of these shapes, with the reason. None today. */
const allowed = new Map<string, string>();

type Finding = { file: string; shape: string; excerpt: string };

export function findSwallowedNotFound(source: string): Array<{ shape: string; excerpt: string }> {
  const findings: Array<{ shape: string; excerpt: string }> = [];
  const add = (shape: string, excerpt: string) =>
    findings.push({ shape, excerpt: excerpt.replace(/\s+/g, ' ').slice(0, 120) });

  // try { … } catch { notFound(); }
  for (const match of source.matchAll(/catch\s*(?:\([^)]*\))?\s*\{\s*(?:return\s+)?notFound\(\);?\s*\}/g)) {
    add('catch-all → notFound()', match[0]);
  }
  // .catch(async () => { …; return notFound(); })
  for (const match of source.matchAll(/\.catch\(\s*async\s*\([^)]*\)\s*=>\s*\{[\s\S]{0,500}?notFound\(\)/g)) {
    add('.catch(…) → notFound()', match[0]);
  }

  // `if (!x) notFound()`, or an `if (!x) { … notFound(); }` block.
  const notFoundGuards = new Set(
    [...source.matchAll(/if\s*\(\s*!\s*(\w+)\b[^)]*\)\s*(?:notFound\(\)|\{[\s\S]{0,400}?notFound\(\))/g)]
      .map((m) => m[1]!),
  );
  if (notFoundGuards.size === 0) return findings;

  // catch { x = null; } … if (!x) notFound()
  for (const match of source.matchAll(/catch\s*(?:\([^)]*\))?\s*\{\s*(\w+)\s*=\s*null;?\s*\}/g)) {
    if (notFoundGuards.has(match[1]!)) add('catch-all → null → notFound()', match[0]);
  }

  // const x = await read.catch(() => null); … if (!x) notFound()
  // const [x, y] = await Promise.all([read.catch(() => null), …]); … if (!x) notFound()
  const declaration = /(?:const|let)\s+(\[[^\]]*\]|\w+)\s*(?::[^=]+)?=\s*await\s+([\s\S]*?);\n/g;
  for (const match of source.matchAll(declaration)) {
    const [, target, initializer] = match as unknown as [string, string, string];
    if (target.startsWith('[')) {
      const names = target.slice(1, -1).split(',').map((name) => name.trim().split(/[\s:=]/)[0] ?? '');
      const elements = promiseAllElements(initializer);
      names.forEach((name, index) => {
        if (name && notFoundGuards.has(name) && swallowsToNull(elements[index] ?? '')) {
          add('.catch(() => null) → notFound()', `${name} = ${elements[index]}`);
        }
      });
    } else if (notFoundGuards.has(target) && swallowsToNull(initializer)) {
      add('.catch(() => null) → notFound()', `${target} = ${initializer}`);
    }
  }
  return findings;
}

/**
 * A server read that answers a refusal from the API without first sending an
 * ended session to sign in.
 *
 * The API refuses a request whose session has ended with codes that
 * `isAccessDeniedError` and `isExplicitAccessDeniedError` also count as "no
 * access" (`AUTHENTICATION_REQUIRED`, `TOKEN_INVALID`). A page that asks only
 * them shows "no access", "unavailable" or 404 when the session ends while it
 * loads. Such a file must also call `resumeIfSessionEnded`, `refuse` or
 * `isSessionEnded`.
 */
export function findDenialWithoutResume(source: string): string[] {
  if (!source.includes("from '@/lib/orpc-server'")) return [];
  if (/\b(?:resumeIfSessionEnded|refuse|isSessionEnded)\(/.test(source)) return [];
  return [...source.matchAll(/\bis(?:Explicit)?AccessDeniedError\([^)]*\)/g)].map((m) => m[0]);
}

function swallowsToNull(expression: string): boolean {
  return /\.catch\(\s*\([^)]*\)\s*(?::[^=]+)?=>\s*null\s*\)/.test(expression) ||
    /\.then\([\s\S]*,\s*\([^)]*\)\s*=>\s*null\s*\)/.test(expression);
}

/** The top-level elements of `Promise.all([…])`, or nothing. */
function promiseAllElements(initializer: string): string[] {
  const start = initializer.indexOf('Promise.all([');
  if (start < 0) return [];
  const elements: string[] = [];
  let depth = 0;
  let current = '';
  for (const char of initializer.slice(start + 'Promise.all(['.length)) {
    if ('([{'.includes(char)) depth += 1;
    if (')]}'.includes(char)) {
      if (depth === 0) break;
      depth -= 1;
    }
    if (char === ',' && depth === 0) {
      elements.push(current);
      current = '';
    } else {
      current += char;
    }
  }
  if (current.trim()) elements.push(current);
  return elements;
}

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.(ts|tsx)$/.test(name) && !/\.spec\.tsx?$/.test(name) ? [path] : [];
  });
}

describe('no "Page not found" for a failed read', () => {
  it('finds no read that turns every failure into a 404', () => {
    const base = process.cwd();
    const findings: Finding[] = roots
      .flatMap((root) => sourceFiles(join(base, root)))
      .flatMap((path) => {
        const file = relative(base, path);
        if (allowed.has(file)) return [];
        return findSwallowedNotFound(readFileSync(path, 'utf8')).map((finding) => ({ file, ...finding }));
      });

    expect(findings).toEqual([]);
  });

  it('finds no server read that answers an ended session as "no access"', () => {
    const base = process.cwd();
    const findings = roots
      .flatMap((root) => sourceFiles(join(base, root)))
      .flatMap((path) => {
        const file = relative(base, path);
        return findDenialWithoutResume(readFileSync(path, 'utf8')).map((call) => ({ file, call }));
      });

    expect(findings).toEqual([]);
  });

  it.each([
    ['flags', "import { createServerORPCClient } from '@/lib/orpc-server';\ntry { x = await read(); } catch (error) {\n  denied = isAccessDeniedError(error);\n}", 1],
    ['allows', "import { createServerORPCClient } from '@/lib/orpc-server';\ntry { x = await read(); } catch (error) {\n  await resumeIfSessionEnded(error);\n  denied = isAccessDeniedError(error);\n}", 0],
    ['ignores', "try { x = await orpc.read(); } catch (error) {\n  denied = isAccessDeniedError(error);\n}", 0],
  ])('%s an access check in a server read without the session check', (_, source, count) => {
    expect(findDenialWithoutResume(source)).toHaveLength(count);
  });

  describe('the detector', () => {
    it.each([
      ['a catch-all', "try { x = await read(); } catch {\n    notFound();\n  }"],
      ['a swallowed read', "const detail = await client.read({ id })\n    .catch(() => null);\n  if (!detail) notFound();"],
      ['a typed swallow', "const page = await client.read().catch((): Page | null => null);\nif (!page) notFound();"],
      ['a swallowed read in Promise.all', "const [academy, list] = await Promise.all([\n  client.get({ id }).catch(() => null),\n  client.list(),\n]);\nif (!academy) notFound();"],
      ['a null assignment', "try { context = await read(); } catch {\n    context = null;\n  }\n  if (!context) {\n    notFound();\n  }"],
      ['an async catch', "await client.get().catch(async () => {\n  await moved({ path: (id) => `/x/${id}` });\n  return notFound();\n});"],
      ['a null assignment before a redirect attempt', "try { context = await read(); } catch {\n    context = null;\n  }\n  if (!context) {\n    await redirectIfMoved({ lectureId });\n    notFound();\n  }"],
    ])('flags %s', (_, source) => {
      expect(findSwallowedNotFound(source)).not.toEqual([]);
    });

    it.each([
      ['the helper', "const detail = await readOrAbsent(client.read({ id }));\nif (!detail) notFound();"],
      ['a panel that degrades', "const [academy, list] = await Promise.all([\n  readOrAbsent(client.get({ id })),\n  client.list().catch(() => null),\n]);\nif (!academy) notFound();"],
      ['a role gate', "if (!canManage(roles)) notFound();"],
    ])('allows %s', (_, source) => {
      expect(findSwallowedNotFound(source)).toEqual([]);
    });
  });
});
