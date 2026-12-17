import { Hero } from "@/components/site/hero";
import { BookOpen, GraduationCap, MonitorPlay, Trophy } from "@/components/ui/icons";
import type { MarketingT } from "@/i18n/types";

export function HeroSection({ t }: { t: MarketingT }) {
  return (
    <Hero
      studioHref="/cove-studio"
      contactHref="#contact"
      copy={{
        eyebrow: t("hero.eyebrow"),
        titleLead: t("hero.title_lead"),
        titleRest: t("hero.title_rest"),
        lead: t("hero.lead"),
        ctaPrimary: t("hero.cta_primary"),
        ctaSecondary: t("hero.cta_secondary"),
        activitiesLabel: t("hero.activities_label"),
      }}
      activities={[
        {
          hue: "teal",
          Icon: MonitorPlay,
          title: t("hero.exhibition_title"),
          body: t("hero.exhibition_body"),
          photo: "/photos/exhibition.jpg",
          alt: t("hero.exhibition_alt"),
        },
        {
          hue: "blue",
          Icon: BookOpen,
          title: t("hero.academy_title"),
          body: t("hero.academy_body"),
          photo: "/photos/seminar.jpg",
          alt: t("hero.academy_alt"),
        },
        {
          hue: "coral",
          Icon: GraduationCap,
          title: t("hero.lecture_title"),
          body: t("hero.lecture_body"),
          photo: "/photos/audience/university.jpg",
          alt: t("hero.lecture_alt"),
        },
        {
          hue: "sun",
          Icon: Trophy,
          title: t("hero.competition_title"),
          body: t("hero.competition_body"),
          photo: "/photos/competition.jpg",
          alt: t("hero.competition_alt"),
        },
      ]}
    />
  );
}
