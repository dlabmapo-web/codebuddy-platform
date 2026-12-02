export type CaseDiffLine = { number: number; text: string };
export type CaseDiffRow = { ours: CaseDiffLine | null; theirs: CaseDiffLine | null; changed: boolean };

const MAX_TEXT = 131_072;
const MAX_ROWS = 350;
const MAX_CELLS = 65_536;

/** Match equal entries, trimming common ends before running a bounded LCS. */
function align(ours: string[], theirs: string[]): Array<[number, number]> | null {
  const matches: Array<[number, number]> = [];
  let start = 0;
  while (start < ours.length && start < theirs.length && ours[start] === theirs[start]) {
    matches.push([start, start]);
    start++;
  }
  let aEnd = ours.length, bEnd = theirs.length;
  while (aEnd > start && bEnd > start && ours[aEnd - 1] === theirs[bEnd - 1]) {
    aEnd--;
    bEnd--;
  }
  const height = aEnd - start, width = bEnd - start;
  if (height && width) {
    const stride = width + 1;
    if ((height + 1) * stride > MAX_CELLS) return null;
    const suffix = new Uint16Array((height + 1) * stride);
    for (let a = height - 1; a >= 0; a--) {
      for (let b = width - 1; b >= 0; b--) {
        const i = a * stride + b;
        suffix[i] = ours[start + a] === theirs[start + b]
          ? 1 + suffix[i + stride + 1]
          : Math.max(suffix[i + stride], suffix[i + 1]);
      }
    }
    for (let a = 0, b = 0; a < height && b < width;) {
      const i = a * stride + b;
      if (ours[start + a] === theirs[start + b]) {
        matches.push([start + a, start + b]);
        a++;
        b++;
      } else if (suffix[i + stride] >= suffix[i + 1]) a++;
      else b++;
    }
  }
  for (let i = 0; i < ours.length - aEnd; i++) matches.push([aEnd + i, bEnd + i]);
  return matches;
}

/** Keep real one-based line numbers across insertions, deletions and separate edits. */
export function compareCaseLines(before: string, after: string): CaseDiffRow[] | null {
  if (before.length + after.length > MAX_TEXT) return null;
  const ours = before === '' ? [] : before.split('\n');
  const theirs = after === '' ? [] : after.split('\n');
  if (ours.length > MAX_ROWS || theirs.length > MAX_ROWS) return null;
  const matches = align(ours, theirs);
  if (!matches) return null;
  const rows: CaseDiffRow[] = [];
  let a = 0, b = 0;
  for (const [aMatch, bMatch] of [...matches, [ours.length, theirs.length]]) {
    while (a < aMatch || b < bMatch) {
      rows.push({
        ours: a < aMatch ? { number: a + 1, text: ours[a++] } : null,
        theirs: b < bMatch ? { number: b + 1, text: theirs[b++] } : null,
        changed: true,
      });
    }
    if (aMatch < ours.length) {
      rows.push({ ours: { number: a + 1, text: ours[a++] }, theirs: { number: b + 1, text: theirs[b++] }, changed: false });
    }
  }
  return rows;
}

type Fragment = { text: string; changed: boolean };

/** Highlight whole values (42 → 48), preserving common tokens between edits. */
export function highlightCaseLine(ours: string, theirs: string): [Fragment[], Fragment[]] {
  const tokens = (text: string) => text.match(/\s+|[\p{L}\p{N}_]+|[^\s\p{L}\p{N}_]/gu) ?? [];
  if (ours.length + theirs.length > 4096) return [[{ text: ours, changed: true }], [{ text: theirs, changed: true }]];
  const a = tokens(ours), b = tokens(theirs);
  const common = align(a, b) ?? [];
  function fragments(values: string[], side: 0 | 1) {
    const unchanged = new Set(common.map(match => match[side]));
    const result: Fragment[] = [];
    values.forEach((text, index) => {
      const changed = !unchanged.has(index);
      const last = result.at(-1);
      if (last?.changed === changed) last.text += text;
      else result.push({ text, changed });
    });
    return result;
  }
  return [fragments(a, 0), fragments(b, 1)];
}
