import type { SiteLocale } from "@cove/i18n/settings";

// Same 18×12 SVGs as Studio. The marketing image is built without @cove/web.
const stripe = Number((16 / 13).toFixed(4));
const redStripes = [0, 2, 4, 6, 8, 10, 12].map((i) => Number((i * stripe).toFixed(4)));
const stars = [0, 1, 2, 3, 4].flatMap((row) => {
  const y = Number((0.86 + row * 1.723).toFixed(4));
  const xs = row % 2 ? [1.92, 3.84, 5.76, 7.68] : [0.96, 2.88, 4.8, 6.72, 8.64];
  return xs.map((x) => ({ x, y }));
});

export function LocaleFlag({ locale }: { locale: SiteLocale }) {
  return (
    <svg
      aria-hidden="true"
      className="h-3 w-[1.125rem] shrink-0 overflow-hidden rounded-[2px]"
      viewBox="0 0 24 16"
    >
      <rect fill="#FFFFFF" height="16" width="24" />
      {locale === "ko" ? (
        <>
          <circle cx="12" cy="8" fill="#CD2E3A" r="3.6" />
          <path
            d="M8.4 8a1.8 1.8 0 0 1 3.6 0 1.8 1.8 0 0 0 3.6 0 3.6 3.6 0 0 1-7.2 0"
            fill="#0047A0"
          />
          <Trigram angle={-57} x={5.2} y={3.6} />
          <Trigram angle={57} x={18.8} y={3.6} />
          <Trigram angle={57} x={5.2} y={12.4} />
          <Trigram angle={-57} x={18.8} y={12.4} />
        </>
      ) : (
        <>
          {redStripes.map((y) => (
            <rect fill="#B31942" height={stripe} key={y} width="24" y={y} />
          ))}
          <rect fill="#0A3161" height={stripe * 7} width="9.6" />
          <g fill="#FFFFFF">
            {stars.map(({ x, y }) => (
              <circle cx={x} cy={y} key={`${x}-${y}`} r="0.42" />
            ))}
          </g>
        </>
      )}
    </svg>
  );
}

function Trigram({ angle, x, y }: { angle: number; x: number; y: number }) {
  return (
    <g fill="#0A0A0A" transform={`translate(${x} ${y}) rotate(${angle})`}>
      <rect height="0.62" width="4" x="-2" y="-1.48" />
      <rect height="0.62" width="4" x="-2" y="-0.31" />
      <rect height="0.62" width="4" x="-2" y="0.86" />
    </g>
  );
}
