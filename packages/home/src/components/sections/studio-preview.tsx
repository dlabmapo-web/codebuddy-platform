import Link from "next/link";

import { Reveal } from "@/components/site/reveal";
import { Section, SectionHead, Shell } from "@/components/site/section";
import { buttonVariants } from "@/components/ui/button";
import { ArrowRight } from "@/components/ui/icons";
import type { MarketingT } from "@/i18n/types";
import { StudioScreens } from "./studio/screens";

export function StudioPreview({ t }: { t: MarketingT }) {
  return (
    <Section id="studio" ground="deep" className="cove-studio-showcase cove-showcase-island">
      <Shell className="relative">
        <div className="flex flex-col items-start justify-between gap-6 lg:flex-row lg:items-end">
          <SectionHead
            className="[&_h2]:max-w-[20em] [&_p]:max-w-[62ch]"
            hue="teal"
            onDeep
            eyebrow={t("studio.eyebrow")}
            title={t("studio.title")}
            lead={t("studio.lead")}
          />
          <Link
            href="/cove-studio"
            className={buttonVariants({ variant: "onDeepSolid", size: "lg" })}
          >
            {t("studio.cta")}
            <ArrowRight className="size-4" />
          </Link>
        </div>
        <Reveal className="mt-10 sm:mt-14">
          <StudioScreens layout="stage" dark t={t} />
        </Reveal>
      </Shell>
    </Section>
  );
}
