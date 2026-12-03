import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { fallbackLocale, layoutNamespaces, locales, type Locale } from "./settings.js";

const localesDir = join(import.meta.dirname, "locales");

/**
 * Total bytes of the layout namespaces allowed in the root RSC payload.
 *
 * Raised from 50 KiB when Answer records landed: `learn` is a layout namespace
 * and the student history page, the historical-submission workspace copy, and
 * the lecture progress labels all belong to it. The per-namespace cap below is
 * the one that still forces a split, and nothing here has reached it.
 *
 * Raised from 56 KiB twice over, on two branches at once: the console's
 * people operations added error codes, and the class assistant-teacher copy
 * added a dialog, a removal confirmation and the panel's labels. Each branch
 * raised this to fit its own half — 58 and 59 KiB — and merging them put `ko`
 * at 59.25 KiB, above both. 60 KiB is what the two together actually need.
 *
 * That is the third raise, and the split this comment keeps asking for is now
 * overdue rather than optional. `errors` is the better target than it looks: a
 * third of its codes are raised only under `/admin`, and it grows by a line
 * with every surface the platform gains, which Korean pays three bytes a
 * character for. `classes` is the other candidate — 20 consumers, 19 of them
 * under `/classes/`, which already mounts a page provider; the twentieth is
 * `teach/loading.tsx`, borrowing four column labels that belong in `teach`
 * anyway. Either is its own change with its own review, because moving files
 * off `useLayoutTranslation` fails by rendering raw keys rather than by
 * failing a build.
 */
const TOTAL_BUDGET_BYTES = 60 * 1024;
/**
 * Bytes above which a single namespace should move to a page provider.
 *
 * Raised from 15 KiB for the exam codes (QA S-06): `ko/errors.json` was
 * 3 bytes under the old cap, and every `AppErrorCode` must be a key of
 * `errors` for the typed `t()` calls across the app. Splitting `errors`, as
 * the comment above asks, is still the real fix and still its own change.
 */
const NAMESPACE_BUDGET_BYTES = 16 * 1024;

type Json = Record<string, unknown>;

function namespaceFiles(locale: string): string[] {
  return readdirSync(join(localesDir, locale))
    .filter((file) => file.endsWith(".json"))
    .sort();
}

function read(locale: string, file: string): Json {
  return JSON.parse(readFileSync(join(localesDir, locale, file), "utf8")) as Json;
}

const marketing = new Set(["marketing.json", "product.json"]);
function shipsNamespace(locale: Locale, file: string): boolean {
  return locale !== "vi" || !marketing.has(file);
}

function flatten(value: unknown, path = ""): Map<string, unknown> {
  if (value === null || typeof value !== "object") return new Map([[path, value]]);
  return new Map(Object.entries(value).flatMap(([key, child]) =>
    [...flatten(child, path ? `${path}.${key}` : key)]));
}

function interpolation(value: string): string[] {
  return (value.match(/\{\{[^{}]+\}\}/g) ?? []).sort();
}

function richTags(value: string): string[] {
  return value.match(/<\/?(?:[a-zA-Z][\w-]*|\d+)(?:\s[^<>]*)?\s*\/?>/g) ?? [];
}

/**
 * Korean has no grammatical plural, so i18next gives `ko` only an `_other`
 * form while English needs `_one` and `_other`. Collapsing the suffix is what
 * makes parity checkable across the two.
 */
function logicalKeys(value: Json, prefix = ""): Set<string> {
  const keys = new Set<string>();
  for (const [rawKey, child] of Object.entries(value)) {
    const key = rawKey.replace(/_(zero|one|two|few|many|other)$/, "");
    const path = prefix ? `${prefix}.${key}` : key;
    if (child !== null && typeof child === "object" && !Array.isArray(child)) {
      for (const nested of logicalKeys(child as Json, path)) keys.add(nested);
    } else {
      keys.add(path);
    }
  }
  return keys;
}

describe("locale files", () => {
  const reference = namespaceFiles(fallbackLocale);

  it("ships all Studio namespaces and keeps marketing en/ko only", () => {
    for (const locale of locales) {
      expect(namespaceFiles(locale), `namespaces in ${locale}`).toEqual(
        reference.filter((file) => shipsNamespace(locale, file)),
      );
    }
  });

  describe.each(reference)("%s", (file) => {
    const referenceKeys = logicalKeys(read(fallbackLocale, file));

    it.each(locales.filter((locale) => locale !== fallbackLocale && shipsNamespace(locale, file)))(
      `has every key translated in %s`,
      (locale) => {
        const keys = logicalKeys(read(locale, file));
        const missing = [...referenceKeys].filter((key) => !keys.has(key));
        const extra = [...keys].filter((key) => !referenceKeys.has(key));
        expect({ missing, extra }).toEqual({ missing: [], extra: [] });
      },
    );

    it("has no empty values", () => {
      for (const locale of locales.filter((locale) => shipsNamespace(locale, file))) {
        const flat = JSON.stringify(read(locale, file));
        expect(flat, `${locale}/${file}`).not.toMatch(/:\s*""/);
      }
    });

    if (shipsNamespace("vi", file)) {
      it("preserves Vietnamese plural forms, interpolation, and rich text tags", () => {
        const english = flatten(read(fallbackLocale, file));
        // Vietnamese has only the CLDR 'other' category. Keep explicit _zero
        // messages, which i18next uses as overrides rather than plural rules.
        const expected = [...english.keys()].filter((key) =>
          !(key.endsWith("_one") && english.has(`${key.slice(0, -4)}_other`)));
        const vietnamese = flatten(read("vi", file));
        expect([...vietnamese.keys()].sort()).toEqual(expected.sort());
        for (const key of expected) {
          const src = english.get(key);
          const tgt = vietnamese.get(key);
          if (typeof src !== "string") {
            expect(tgt, key).toEqual(src);
            continue;
          }
          expect(typeof tgt, key).toBe("string");
          expect(tgt as string, key).not.toMatch(/▁|\uFFFD/);
          expect(interpolation(tgt as string), key).toEqual(interpolation(src));
          expect(richTags(tgt as string), key).toEqual(richTags(src));
        }
      });
    }
  });

  it("stays inside the layout payload budget", () => {
    const layout = new Set<string>(
      layoutNamespaces.map((namespace) => `${namespace}.json`),
    );
    for (const locale of locales) {
      let total = 0;
      for (const file of namespaceFiles(locale)) {
        const bytes = readFileSync(join(localesDir, locale, file)).byteLength;
        // Every namespace is capped, whichever provider loads it: one that
        // large is a payload problem on whatever route it ships with.
        expect(
          bytes,
          `${locale}/${file} should be split`,
        ).toBeLessThan(NAMESPACE_BUDGET_BYTES);
        // Only the layout list counts toward the root payload. A page-scoped
        // namespace is paid for by the one route that mounts it.
        if (layout.has(file)) total += bytes;
      }
      expect(total, `${locale} layout total`).toBeLessThan(TOTAL_BUDGET_BYTES);
    }
  });

  it("loads every layout namespace from a file that exists", () => {
    const files = new Set(namespaceFiles(fallbackLocale));
    for (const namespace of layoutNamespaces) {
      expect(files, namespace).toContain(`${namespace}.json`);
    }
  });
});
