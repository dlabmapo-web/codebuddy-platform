import Link from "next/link";
import { Wave } from "@/components/brand/wave";

import { StudioScreens } from "./screens";
import { Shell } from "@/components/site/section";
import { buttonVariants } from "@/components/ui/button";
import { ArrowLeft } from "@/components/ui/icons";
import type { MarketingT, ProductT } from "@/i18n/types";

/**
 * The product hero, on Cove Studio's own blue.
 *
 * The product tour opens in light mode here and dark mode on the homepage.
 */
export function StudioHero({
  t,
  marketing,
  appUrl,
}: {
  t: ProductT;
  marketing: MarketingT;
  appUrl: string;
}) {
  return (
    <section className="cove-product-hero cove-studio-grad relative isolate overflow-hidden pt-[72px] text-on-deep">
      <div className="cove-product-current" aria-hidden="true">
        <Wave tone="onDeep" className="h-full w-full" />
      </div>
      <Shell className="relative">
        <div className="flex flex-col gap-12 pt-16 pb-10 lg:gap-16 lg:pt-24 lg:pb-16">
          <div className="mx-auto max-w-[900px] text-center">
            <Link
              href="/"
              className="font-display cove-eyebrow inline-flex items-center gap-2 text-[13px] font-semibold uppercase tracking-[0.14em] text-white/70 transition-colors hover:text-white"
            >
              <ArrowLeft className="size-3.5" />
              {t("hero.back")}
            </Link>
            <h1 className="cove-rise mt-8 text-[clamp(2.25rem,5vw,4.25rem)] font-extrabold tracking-[-0.035em] text-on-deep">
              {t("hero.title")}
            </h1>
            <p className="cove-rise mx-auto mt-7 max-w-[64ch] text-[17px] leading-[1.8] text-white/85 [animation-delay:140ms]">
              {t("hero.lead")}
            </p>
            <div className="cove-rise mt-9 flex flex-wrap justify-center gap-3 [animation-delay:240ms]">
              <Link
                href="/#contact"
                className={buttonVariants({
                  variant: "onDeepSolid",
                  size: "lg",
                })}
              >
                {t("hero.cta_primary")}
              </Link>
              <a
                href={appUrl}
                className={buttonVariants({
                  variant: "onDeepOutline",
                  size: "lg",
                })}
              >
                {t("hero.cta_secondary")}
              </a>
            </div>
          </div>

          <div className="cove-product-stage mx-auto w-full max-w-[1040px]">
            <div className="cove-rise [animation-delay:320ms]">
              <StudioScreens layout="stage" t={marketing} />
            </div>
          </div>
        </div>
      </Shell>
    </section>
  );
}
