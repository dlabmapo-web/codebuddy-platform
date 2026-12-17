import { Reveal } from "@/components/site/reveal";
import { Section, SectionHead, Shell } from "@/components/site/section";
import type { MarketingT, ProductT } from "@/i18n/types";
import { StudioScreens } from "./screens";

export function Teachers({ t, marketing }: { t: ProductT; marketing: MarketingT }) {
  return (
    <Section id="teachers" ground="mist">
      <Shell>
        <SectionHead
          centered
          hue="blue"
          eyebrow={t("teacher.eyebrow")}
          title={t("teacher.title")}
          lead={t("teacher.lead")}
        />
        <Reveal className="mt-10 sm:mt-14">
          <StudioScreens layout="teacher" t={marketing} />
        </Reveal>
      </Shell>
    </Section>
  );
}
