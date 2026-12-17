import { Reveal } from "@/components/site/reveal";
import { Section, SectionHead, Shell } from "@/components/site/section";
import { buttonVariants } from "@/components/ui/button";
import { ArrowRight } from "@/components/ui/icons";
import type { MarketingT } from "@/i18n/types";
import { StudioScreens } from "./screens";

const studioUrl = process.env.NEXT_PUBLIC_STUDIO_URL ?? "https://cs.coveedu.com";

export function Materials({ t }: { t: MarketingT }) {
  return (
    <Section id="materials" ground="cool">
      <Shell>
        <SectionHead
          centered
          hue="blue"
          eyebrow={t("tour.library_label")}
          title={t("tour.title")}
          lead={t("tour.lead")}
        />
        <Reveal className="mt-10 sm:mt-14">
          <StudioScreens layout="library" t={t} />
        </Reveal>

        <div id="turtle" className="mt-12 grid scroll-mt-[72px] items-center gap-9 border-t border-ink/10 pt-16 lg:mt-20 lg:grid-cols-[2fr_3fr] lg:gap-16 lg:pt-24">
          <div>
            <SectionHead
              hue="teal"
              eyebrow={t("tour.turtle_label")}
              title={t("tour.turtle_title")}
              lead={t("tour.turtle_body")}
            />
            <a
              href={new URL("/turtle", studioUrl).href}
              className={buttonVariants({ className: "mt-7", size: "lg" })}
            >
              {t("tour.turtle_cta")}
              <ArrowRight className="size-4" />
            </a>
          </div>
          <Reveal className="min-w-0">
            <StudioScreens layout="turtle" t={t} />
          </Reveal>
        </div>
      </Shell>
    </Section>
  );
}
