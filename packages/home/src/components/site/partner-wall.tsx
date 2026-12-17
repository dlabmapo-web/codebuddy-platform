/**
 * The partners, travelling.
 *
 * The client's full-colour marks sit directly on the section. Standalone
 * emblems get both university names alongside, like the Yonsei wordmark.
 *
 * `src` is optional so a partner can be listed before a usable file exists;
 * the entry then falls back to the name as a wordmark.
 *
 * These are third-party marks. Publishing them is the client's call and their
 * agreements — see §10 of
 * docs/superpowers/specs/2026-08-11-coveedu-marketing-site-design.md.
 */
export type Partner = { name: string; src?: string; englishName?: string };

const PARTNERS: Partner[] = [
  { name: "AI LEADERS", src: "/partners/ai-leaders.png" },
  { name: "아주대학교", englishName: "Ajou University", src: "/partners/ajou.svg" },
  { name: "GigaVis", src: "/partners/gigavis.png" },
  { name: "인하대학교", englishName: "Inha University", src: "/partners/inha.svg" },
  { name: "디랩코딩학원", src: "/partners/dlab-coding.png" },
  { name: "AIIRC", src: "/partners/aiirc.png" },
  { name: "MILITERA", src: "/partners/militera.png" },
  { name: "SAMSUNG", src: "/partners/samsung.png" },
  { name: "연세대학교", src: "/partners/yonsei.png" },
  { name: "kakao", src: "/partners/kakao.png" },
];

function Mark({
  partner,
  duplicate,
}: {
  partner: Partner;
  /** The seamless loop needs a second copy of the track; nobody needs to hear it. */
  duplicate?: boolean;
}) {
  return (
    <li
      aria-hidden={duplicate || undefined}
      className="flex w-[200px] shrink-0 items-center justify-center gap-2 px-6 lg:w-[248px] lg:px-8 motion-reduce:max-w-[min(50%,224px)] motion-reduce:px-2"
    >
      {partner.src ? (
        // Small local marks have varying aspect ratios and share a display height.
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={partner.src}
          alt={duplicate ? "" : partner.name}
          loading="lazy"
          className="h-[46px] w-auto min-w-0 max-w-full object-contain lg:h-[54px]"
        />
      ) : (
        <span className="font-display text-center text-[15px] font-semibold tracking-[-0.01em] text-sub">
          {partner.name}
        </span>
      )}
      {partner.englishName && (
        <span
          aria-hidden="true"
          className="shrink-0 text-center text-xl/none font-bold whitespace-nowrap text-ink lg:text-2xl/none"
        >
          {partner.name}
          <span className="mt-1 block font-display text-[10px] font-semibold tracking-wide uppercase lg:text-[11px]">
            {partner.englishName}
          </span>
        </span>
      )}
    </li>
  );
}

/**
 * Translating two identical tracks by -50% keeps the loop seamless. A fixed
 * duration per mark preserves the speed as partners join. Reduced motion
 * hides the duplicate track and wraps the original into a centred grid.
 */
export function PartnerWall() {
  return (
    <div className="cove-marquee-mask relative">
      <ul
        className="cove-marquee"
        style={
          { "--marquee-duration": `${PARTNERS.length * 5.75}s` } as React.CSSProperties
        }
      >
        {[...PARTNERS, ...PARTNERS].map((partner, index) => (
          <Mark
            key={`${partner.name}-${index}`}
            partner={partner}
            duplicate={index >= PARTNERS.length}
          />
        ))}
      </ul>
    </div>
  );
}
