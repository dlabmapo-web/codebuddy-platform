import { Reveal } from "@/components/site/reveal";
import { Section, SectionHead, Shell } from "@/components/site/section";
import type { MarketingT } from "@/i18n/types";
import { StudioScreens } from "./screens";

export function Classroom({ t }: { t: MarketingT }) {
  return (
    <Section id="classroom" className="lg:py-24">
      <Shell>
        <SectionHead
          centered
          hue="teal"
          eyebrow={t("tour.teacher_label")}
          title={t("tour.classroom_title")}
          lead={t("tour.classroom_lead")}
        />
        <Reveal className="mt-10 sm:mt-14">
          <StudioScreens layout="classroom" t={t} />
        </Reveal>
      </Shell>
    </Section>
  );
}
